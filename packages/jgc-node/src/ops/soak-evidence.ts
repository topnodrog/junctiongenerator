import type { ExplorerSummary } from "../network/explorer-summary.js";
export { explorerSummary as parseExplorerEvidence } from "../network/explorer-summary.js";
import type { ExplorerSnapshot } from "../network/public-testnet-api.js";
import { parseJGC } from "../wallet/wallet.js";
import { TESTNET_GENESIS_HASH, TESTNET_NETWORK } from "../config/networks.js";
import { BLOCKS_PER_EPOCH, getCumulativeSupply } from "../consensus/emission.js";

export type SoakEvidenceSeverity = "pass" | "warn" | "fail";

export interface SoakEvidenceCheck {
  id: string;
  severity: SoakEvidenceSeverity;
  message: string;
}

export interface SoakEvidenceReport {
  capturedAt: string;
  status: SoakEvidenceSeverity;
  checks: SoakEvidenceCheck[];
  observed: {
    height: number;
    tipHash: string;
    settlementsCompleted: number;
    participantCount: number;
    recentAverageBlockIntervalSec: number | null;
  };
  summary: { passed: number; warnings: number; failures: number };
}

const EXPECTED_NETWORK = TESTNET_NETWORK.chainId;
const EXPECTED_PROOF_MODE = TESTNET_NETWORK.proofMode;
const EXPECTED_GENESIS = TESTNET_GENESIS_HASH;
const EXPECTED_BLOCK_INTERVAL_SEC = TESTNET_NETWORK.targetBlockIntervalSec;

function add(
  checks: SoakEvidenceCheck[],
  id: string,
  severity: SoakEvidenceSeverity,
  message: string,
): void {
  checks.push({ id, severity, message });
}

export function evaluateExplorerEvidence(snapshot: ExplorerSummary | ExplorerSnapshot): SoakEvidenceReport {
  const checks: SoakEvidenceCheck[] = [];
  const identityMatches = snapshot.network === EXPECTED_NETWORK &&
    snapshot.proofMode === EXPECTED_PROOF_MODE &&
    snapshot.genesisHash === EXPECTED_GENESIS;
  add(
    checks,
    "chain.identity",
    identityMatches ? "pass" : "fail",
    identityMatches
      ? `network identity is ${EXPECTED_NETWORK}`
      : `unexpected identity ${snapshot.network}/${snapshot.proofMode}/${snapshot.genesisHash}`,
  );

  const cadenceConfigured = snapshot.targetBlockIntervalSec === EXPECTED_BLOCK_INTERVAL_SEC &&
    snapshot.issuance.settlementIntervalBlocks === BLOCKS_PER_EPOCH;
  add(
    checks,
    "chain.cadence",
    cadenceConfigured ? "pass" : "fail",
    `block target is ${snapshot.targetBlockIntervalSec}s and settlement interval is ${snapshot.issuance.settlementIntervalBlocks}`,
  );

  const zeroPremine = snapshot.issuance.preminedJGTC === "0" &&
    snapshot.issuance.genesisSpendableSupplyJGTC === "0";
  add(checks, "issuance.zero-premine", zeroPremine ? "pass" : "fail", zeroPremine
    ? "zero-premine and zero-genesis-spendable claims hold"
    : "zero-premine issuance claims do not hold");

  // Height zero already accrues the first reward. Check the local schedule
  // even when every amount supplied by the remote node agrees.
  const count = snapshot.height + 1;
  const validHeight = Number.isSafeInteger(count) && count > 0;
  let arithmeticConserved = false;
  try {
    const utxoSupply = parseJGC(snapshot.issuance.utxoSupplyJGTC);
    const pendingEmission = parseJGC(snapshot.issuance.pendingEmissionJGTC);
    const accountedSupply = parseJGC(snapshot.issuance.accountedSupplyJGTC);
    const expectedSupply = parseJGC(snapshot.issuance.expectedSupplyJGTC);
    arithmeticConserved = validHeight && expectedSupply === getCumulativeSupply(count) &&
      utxoSupply >= 0n && pendingEmission >= 0n &&
      (count % BLOCKS_PER_EPOCH !== 0 || pendingEmission === 0n) &&
      utxoSupply + pendingEmission === accountedSupply &&
      accountedSupply === expectedSupply &&
      snapshot.issuance.pendingEmissionJGTC === snapshot.epoch.pendingRewardPoolJGTC;
  } catch {
    arithmeticConserved = false;
  }
  const supplyConserved = snapshot.issuance.supplyConserved && arithmeticConserved;
  add(
    checks,
    "issuance.conservation",
    supplyConserved ? "pass" : "fail",
    `accounted supply ${snapshot.issuance.accountedSupplyJGTC} JGTC; expected ${snapshot.issuance.expectedSupplyJGTC} JGTC`,
  );

  const expectedSettlements = Math.floor(count / BLOCKS_PER_EPOCH);
  add(
    checks,
    "issuance.settlements",
    validHeight && snapshot.issuance.settlementsCompleted === expectedSettlements ? "pass" : "fail",
    `${snapshot.issuance.settlementsCompleted} settlement(s) reported at height ${snapshot.height}`,
  );

  const epochProgressValid = validHeight && snapshot.epoch.index === expectedSettlements &&
    snapshot.epoch.blockIndex === count % BLOCKS_PER_EPOCH &&
    snapshot.epoch.blocksRemaining === BLOCKS_PER_EPOCH - snapshot.epoch.blockIndex &&
    snapshot.epoch.nextSettlementHeight === snapshot.height + snapshot.epoch.blocksRemaining;
  add(
    checks,
    "epoch.progress",
    epochProgressValid ? "pass" : "fail",
    `epoch block ${snapshot.epoch.blockIndex}/${BLOCKS_PER_EPOCH}; next settlement height ${snapshot.epoch.nextSettlementHeight}`,
  );

  const epoch = snapshot.epoch;
  const participantCount = "participants" in epoch ? epoch.participants.length : epoch.participantCount;
  const participationWeight = "participants" in epoch
    ? epoch.participants.reduce((sum, item) => sum + item.participationWeight, 0)
    : epoch.recordedParticipationWeight;
  add(
    checks,
    "epoch.participation",
    participationWeight === epoch.totalParticipationWeight && participantCount <= participationWeight &&
      (participantCount === 0) === (participationWeight === 0) ? "pass" : "fail",
    `${participantCount} recorded keys, ${participationWeight} aggregate weight`,
  );

  const blocks = snapshot.recentBlocks;
  let linked = blocks.length > 0 && blocks[0]!.height === snapshot.height && blocks[0]!.hash === snapshot.tipHash &&
    new Set(blocks.map(block => block.hash)).size === blocks.length &&
    blocks.every(block => block.height !== 0 || block.hash === EXPECTED_GENESIS);
  const intervals: number[] = [];
  for (let index = 0; index < blocks.length - 1; index++) {
    const newer = blocks[index]!;
    const older = blocks[index + 1]!;
    linked = linked && newer.height === older.height + 1 && newer.previousHash === older.hash;
    intervals.push(newer.timestamp - older.timestamp);
  }
  linked = linked && intervals.every(interval => interval > 0);
  add(
    checks,
    "chain.recent-continuity",
    linked ? "pass" : "fail",
    `${blocks.length} recent block(s) form ${linked ? "a contiguous tip segment" : "an invalid tip segment"}`,
  );

  const averageInterval = intervals.length
    ? intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length
    : null;
  if (averageInterval === null) {
    add(checks, "chain.recent-timing", "warn", "not enough recent blocks to measure timing");
  } else {
    const withinPilotBand = averageInterval >= EXPECTED_BLOCK_INTERVAL_SEC * 0.5 &&
      averageInterval <= EXPECTED_BLOCK_INTERVAL_SEC * 1.5;
    add(
      checks,
      "chain.recent-timing",
      withinPilotBand ? "pass" : "warn",
      `recent average block interval is ${averageInterval.toFixed(1)}s`,
    );
  }

  add(
    checks,
    "network.health",
    snapshot.health === "healthy" ? "pass" : snapshot.health === "waiting" ? "warn" : "fail",
    `public producer health is ${snapshot.health} with ${snapshot.peerCount} peer(s)`,
  );

  const summary = {
    passed: checks.filter(check => check.severity === "pass").length,
    warnings: checks.filter(check => check.severity === "warn").length,
    failures: checks.filter(check => check.severity === "fail").length,
  };
  const status: SoakEvidenceSeverity = summary.failures > 0
    ? "fail"
    : summary.warnings > 0
      ? "warn"
      : "pass";
  return {
    capturedAt: snapshot.capturedAt,
    status,
    checks,
    observed: {
      height: snapshot.height,
      tipHash: snapshot.tipHash,
      settlementsCompleted: snapshot.issuance.settlementsCompleted,
      participantCount,
      recentAverageBlockIntervalSec: averageInterval,
    },
    summary,
  };
}
