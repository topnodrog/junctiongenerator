import { hashBlockHeader } from "../consensus/block.js";
import { COINBASE_MATURITY } from "../consensus/utxo.js";
import {
  BLOCKS_PER_EPOCH,
  getCumulativeSupply,
} from "../consensus/emission.js";
import { TESTNET_NETWORK } from "../config/networks.js";
import { quantumScriptPubKeyFromAddress } from "../crypto/pq.js";
import { formatJGC } from "../wallet/wallet.js";
import type { DesignatedBlockProducer } from "./designated-producer.js";
import type { JGCNode } from "./node.js";
import type { ExplorerSummary } from "./explorer-summary.js";

const MAX_RECENT_BLOCKS = 12;

// The retired, private recorder still reads old snapshots for local comparison.
export type ExplorerBlock = ExplorerSummary["recentBlocks"][number] & { participants: string[] };
export type ExplorerSnapshot = Omit<ExplorerSummary, "epoch" | "recentBlocks"> & {
  producer: ReturnType<DesignatedBlockProducer["getStatus"]>;
  mempoolSize: number;
  pendingContributions: number;
  targetParticipationWeight: number;
  epoch: Omit<ExplorerSummary["epoch"], "participantCount" | "recordedParticipationWeight"> & {
    participants: { address: string; participationWeight: number; sharePercent: number; projectedJGTC: string }[];
  };
  recentBlocks: ExplorerBlock[];
};

export interface AddressBalance {
  address: string;
  currencySymbol: "JGTC";
  balanceJGTC: string;
  pendingJGTC: string;
  totalJGTC: string;
  utxoCount: number;
  asOfHeight: number;
}

function moneyForAddress(node: JGCNode, address: string): AddressBalance {
  const script = quantumScriptPubKeyFromAddress(address);
  const height = node.getChainInfo().tipHeight;
  let spendable = 0n;
  let pending = 0n;
  let utxoCount = 0;
  for (const { entry } of node.getUTXOSet().entries()) {
    if (entry.scriptPubKey !== script) continue;
    utxoCount++;
    if (entry.isCoinbase && height - entry.height < COINBASE_MATURITY) pending += entry.value;
    else spendable += entry.value;
  }
  return {
    address,
    currencySymbol: "JGTC",
    balanceJGTC: formatJGC(spendable),
    pendingJGTC: formatJGC(pending),
    totalJGTC: formatJGC(spendable + pending),
    utxoCount,
    asOfHeight: height,
  };
}

export function addressBalance(node: JGCNode, address: string): AddressBalance {
  if (!/^1QGC[0-9a-f]{40}$/.test(address)) throw new Error("invalid JGTC testnet address");
  return moneyForAddress(node, address);
}

export function explorerSnapshot(
  node: JGCNode,
  producer: DesignatedBlockProducer,
): ExplorerSummary {
  const chain = node.getChainInfo();
  const producerStatus = producer.getStatus();
  const epoch = node.getEpochState();
  const total = epoch.totalEpochTFLOPS;
  const pool = epoch.pendingRewardPool;
  let utxoSupply = 0n;
  for (const { entry } of node.getUTXOSet().entries()) utxoSupply += entry.value;
  const accountedSupply = utxoSupply + pool;
  const expectedSupply = getCumulativeSupply(chain.tipHeight + 1);
  let recordedParticipationWeight = 0;
  for (const weight of epoch.minerContributions.values()) recordedParticipationWeight += weight;

  const recentBlocks: ExplorerSummary["recentBlocks"] = [];
  const firstHeight = Math.max(0, chain.tipHeight - MAX_RECENT_BLOCKS + 1);
  for (let height = chain.tipHeight; height >= firstHeight; height--) {
    const block = node.getBlockAtHeight(height);
    if (!block) continue;
    recentBlocks.push({
      height,
      hash: hashBlockHeader(block.header),
      previousHash: block.header.prevHash,
      timestamp: block.header.timestamp,
      transactionCount: block.transactions.length,
      contributionCount: block.computeProofs.length,
      totalParticipationWeight: block.computeProofs.reduce(
        (sum, contribution) => sum + contribution.proof.tflopsWeight,
        0,
      ),
      computeRoot: block.header.computeRoot,
      epochRoot: block.header.epochRoot,
    });
  }

  const health = producerStatus.lastError
    ? "degraded"
    : chain.tipHeight === 0 || !producerStatus.running
      ? "waiting"
      : "healthy";

  return {
    capturedAt: new Date().toISOString(),
    network: TESTNET_NETWORK.chainId,
    proofMode: TESTNET_NETWORK.proofMode,
    currencySymbol: "JGTC",
    targetBlockIntervalSec: TESTNET_NETWORK.targetBlockIntervalSec,
    genesisHash: hashBlockHeader(node.getBlockAtHeight(0)!.header),
    height: chain.tipHeight,
    tipHash: chain.tipHash,
    peerCount: chain.peerCount,
    health,
    epoch: {
      index: Math.floor(epoch.epochStartHeight / BLOCKS_PER_EPOCH),
      blockIndex: epoch.epochBlockIndex,
      totalParticipationWeight: total,
      pendingRewardPoolJGTC: formatJGC(pool),
      blocksRemaining: BLOCKS_PER_EPOCH - epoch.epochBlockIndex,
      nextSettlementHeight: chain.tipHeight + (BLOCKS_PER_EPOCH - epoch.epochBlockIndex),
      participantCount: epoch.minerContributions.size,
      recordedParticipationWeight,
    },
    issuance: {
      preminedJGTC: "0",
      genesisSpendableSupplyJGTC: "0",
      settlementIntervalBlocks: BLOCKS_PER_EPOCH,
      settlementsCompleted: Math.floor((chain.tipHeight + 1) / BLOCKS_PER_EPOCH),
      utxoSupplyJGTC: formatJGC(utxoSupply),
      pendingEmissionJGTC: formatJGC(pool),
      accountedSupplyJGTC: formatJGC(accountedSupply),
      expectedSupplyJGTC: formatJGC(expectedSupply),
      supplyConserved: accountedSupply === expectedSupply,
    },
    recentBlocks,
  };
}
