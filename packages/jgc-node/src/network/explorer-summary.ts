import { TESTNET_NETWORK } from "../config/networks.js";

// Rebuild the HTTP response and any saved observation from the same allowlist.
// Never serialize the provider's objects or forward participant-level fields.
function section(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(name + " must be a JSON object");
  return value as Record<string, unknown>;
}

function counts<K extends string>(source: Record<string, unknown>, ...keys: K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const n = source[key];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new Error("invalid " + key);
    out[key] = n;
  }
  return out;
}

function digest(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw new Error("invalid block digest");
  return value;
}

function amount(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,20}(\.\d{1,18})?$/.test(value)) throw new Error("invalid issuance amount");
  return value;
}

// Older operators returned one row per key. Reduce these in memory only.
function participation(epoch: Record<string, unknown>) {
  let totals = epoch;
  if (!("participantCount" in epoch) && !("recordedParticipationWeight" in epoch) && Array.isArray(epoch.participants)) {
    let weight = 0;
    for (const row of epoch.participants) {
      weight += counts(section(row, "entry"), "participationWeight").participationWeight;
    }
    totals = { participantCount: epoch.participants.length, recordedParticipationWeight: weight };
  }
  return counts(totals, "participantCount", "recordedParticipationWeight");
}

export function explorerSummary(value: unknown) {
  const row = section(value, "explorer");
  const epoch = section(row.epoch, "explorer.epoch");
  const issued = section(row.issuance, "explorer.issuance");
  const { capturedAt, network, proofMode, currencySymbol, health, recentBlocks } = row;
  if (typeof capturedAt !== "string" || !Number.isFinite(Date.parse(capturedAt))
      || new Date(capturedAt).toISOString() !== capturedAt || network !== TESTNET_NETWORK.chainId
      || proofMode !== TESTNET_NETWORK.proofMode || currencySymbol !== "JGTC"
      || (health !== "healthy" && health !== "waiting" && health !== "degraded")
      || !Array.isArray(recentBlocks) || recentBlocks.length > 12
      || typeof issued.supplyConserved !== "boolean") throw new Error("invalid testnet snapshot");
  return {
    capturedAt, network, proofMode, currencySymbol, health,
    genesisHash: digest(row.genesisHash), tipHash: digest(row.tipHash),
    ...counts(row, "height", "peerCount", "targetBlockIntervalSec"),
    epoch: {
      ...counts(epoch, "index", "blockIndex", "blocksRemaining", "nextSettlementHeight", "totalParticipationWeight"),
      ...participation(epoch),
      pendingRewardPoolJGTC: amount(epoch.pendingRewardPoolJGTC),
    },
    issuance: {
      ...counts(issued, "settlementIntervalBlocks", "settlementsCompleted"),
      preminedJGTC: amount(issued.preminedJGTC),
      genesisSpendableSupplyJGTC: amount(issued.genesisSpendableSupplyJGTC),
      utxoSupplyJGTC: amount(issued.utxoSupplyJGTC),
      pendingEmissionJGTC: amount(issued.pendingEmissionJGTC),
      accountedSupplyJGTC: amount(issued.accountedSupplyJGTC),
      expectedSupplyJGTC: amount(issued.expectedSupplyJGTC),
      supplyConserved: issued.supplyConserved,
    },
    recentBlocks: recentBlocks.map(value => {
      const b = section(value, "recent block");
      return {
        ...counts(b, "height", "timestamp", "transactionCount", "contributionCount", "totalParticipationWeight"),
        hash: digest(b.hash), previousHash: digest(b.previousHash),
        computeRoot: digest(b.computeRoot), epochRoot: digest(b.epochRoot),
      };
    }),
  };
}

export type ExplorerSummary = ReturnType<typeof explorerSummary>;
