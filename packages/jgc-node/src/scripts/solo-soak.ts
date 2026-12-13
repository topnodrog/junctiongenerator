/**
 * Run a repeatable, operator-only multi-node soak on simnet.
 *
 * This deliberately uses the real WebSocket transport and node validation
 * pipeline, but the simnet verifier and zero-value transactions. It creates a
 * five-node line, mines on node A, partitions the tail, then reconnects it and
 * verifies catch-up. The resulting JSON is evidence for local rehearsal only;
 * it cannot satisfy the independent-security or production-proof gates.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createGenesisBlock, hashBlockHeader } from "../consensus/block.js";
import { TARGET_BLOCK_INTERVAL_SECONDS } from "../consensus/emission.js";
import { ScratchBlocks } from "../sim/scratch-blocks.js";
import type { NodeConfig } from "../types/index.js";
import { JGCNode } from "../network/node.js";
import { loadVerifierWasm } from "../crypto/zkp.js";
import { setQuantumVerifierMode } from "../crypto/pq.js";
import { startP2PServer, connectToPeers, type P2PServer, type PeerLinks } from "../network/transport.js";
import { makeGenesisBlock, makeContribution, DEFAULT_MINERS } from "../sim/harness.js";

const DEFAULT_NODES = 5;
const DEFAULT_BLOCKS = 1000;
const DEFAULT_BASE_PORT = 29500;
const MAX_NODES = 9;
const MAX_BLOCKS = 100_000;

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function positiveInteger(raw: string | undefined, fallback: number, name: string, maximum: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be a positive integer <= ${maximum}`);
  }
  return value;
}

const nodeCount = positiveInteger(flag("--nodes"), DEFAULT_NODES, "--nodes", MAX_NODES);
const blockCount = positiveInteger(flag("--blocks"), DEFAULT_BLOCKS, "--blocks", MAX_BLOCKS);
const basePort = positiveInteger(flag("--base-port"), DEFAULT_BASE_PORT, "--base-port", 65_000 - MAX_NODES);
const outputPath = resolve(flag("--output") ?? ".tmp/solo-soak/soak-current.json");
// The long fixture exercises retargeting at protocol spacing. Its synthetic
// header dates are isolated from both the normal genesis and elapsed timers.
const fixtureTime = process.argv.includes("--fixture-time");
const genesis = fixtureTime
  ? createGenesisBlock(undefined, Date.UTC(2024, 0, 1) / 1000, "JGC local fixture clock v1")
  : makeGenesisBlock();

const sleep = (milliseconds: number): Promise<void> => new Promise(resolvePromise => setTimeout(resolvePromise, milliseconds));

async function waitFor(condition: () => boolean, timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return true;
    await sleep(50);
  }
  return condition();
}

// Keep live relay and validation responsive while running faster than network cadence.
const PRODUCTION_INTERVAL_MS = 500;
const STALL_TIMEOUT_MS = 30_000;

async function produceUntil(node: JGCNode, targetHeight: number): Promise<void> {
  for (let height = node.getChainInfo().tipHeight + 1; height <= targetHeight; height++) {
    await sleep(PRODUCTION_INTERVAL_MS);
    for (const miner of DEFAULT_MINERS) {
      const admission = await node.broadcastComputeProof(makeContribution(miner, height));
      if (!admission.ok) throw new Error(`simnet contribution at height ${height}: ${admission.error}`);
    }
    const timestamp = fixtureTime ? genesis.header.timestamp + height * TARGET_BLOCK_INTERVAL_SECONDS : undefined;
    const accepted = await node.submitBlock(node.buildBlockCandidate(timestamp));
    if (!accepted.ok) throw new Error(`local block at height ${height}: ${accepted.error}`);
  }
}

async function confirmTips(nodes: JGCNode[], targetHeight: number, targetHash: string): Promise<void> {
  let lowestHeight = Math.min(...nodes.map(node => node.getChainInfo().tipHeight));
  // Larger gaps can take many normal sync batches. Bound both stalled and advancing runs.
  const deadline = performance.now() + STALL_TIMEOUT_MS + (targetHeight - lowestHeight) * 1000;
  let lastAdvance = performance.now();
  while (performance.now() < deadline && performance.now() - lastAdvance < STALL_TIMEOUT_MS) {
    const tips = nodes.map(node => node.getChainInfo());
    if (tips.every(tip => tip.tipHeight === targetHeight && tip.tipHash === targetHash)) return;
    const minimum = Math.min(...tips.map(tip => tip.tipHeight));
    if (minimum > lowestHeight) {
      lowestHeight = minimum;
      lastAdvance = performance.now();
    }
    await sleep(50);
  }
  throw new Error(`nodes did not converge on ${targetHeight} / ${targetHash}; observed heights ${nodes.map(node => node.getChainInfo().tipHeight).join(", ")}`);
}

function config(port: number): NodeConfig {
  return {
    listenPort: port,
    rpcPort: port - 1000,
    networkMagic: 0xDAB5BFFA,
    maxPeers: 32,
    enableBroker: false,
    junctionGeneratorMode: false,
  };
}

async function main(): Promise<void> {
  setQuantumVerifierMode("simnet");
  await loadVerifierWasm({ mode: "simnet" });
  const scratch: ScratchBlocks[] = [];
  const servers: P2PServer[] = [];
  const links: PeerLinks[] = [];
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();
  const url = (port: number): string => `ws://127.0.0.1:${port}`;

  try {
    mkdirSync(dirname(outputPath), { recursive: true });
    const nodes = Array.from({ length: nodeCount }, (_, index) => {
      if (blockCount * nodeCount <= 5_000) return new JGCNode(config(basePort + index), genesis);
      const store = new ScratchBlocks(dirname(outputPath));
      scratch.push(store);
      return new JGCNode(config(basePort + index), genesis, store);
    });
    console.log(`[SoloSoak] ${startedAt} | single host | header clock: ${fixtureTime ? "synthetic fixture" : "wall"}`);
    for (let index = 0; index < nodes.length; index++) {
      servers.push(await startP2PServer(nodes[index]!, basePort + index));
    }
    for (let index = 1; index < nodes.length; index++) {
      links.push(connectToPeers(nodes[index]!, [url(basePort + index - 1)], { retryMs: 250 }));
    }
    const connected = await waitFor(() => nodes.every((node, index) =>
      node.peerCount() === Number(index > 0) + Number(index + 1 < nodeCount),
    ));
    if (!connected) throw new Error("the local WebSocket line did not connect");

    const producer = nodes[0]!;
    const partitioned = blockCount > 1 && links.length > 0;
    const firstSegment = partitioned ? Math.floor(blockCount / 2) : blockCount;
    await produceUntil(producer, firstSegment);
    const firstTip = producer.getChainInfo().tipHash;
    await confirmTips(nodes, firstSegment, firstTip);

    let partitionedNodeHeight = firstSegment;
    let partitionedTipHash = firstTip;
    let isolatedPeerCount: number | null = null;
    if (partitioned) {
      const tailNode = nodes.at(-1)!;
      links.at(-1)!.close();
      if (!await waitFor(() => tailNode.peerCount() === 0)) throw new Error("tail did not disconnect");

      await produceUntil(producer, blockCount);
      const connectedTip = producer.getChainInfo().tipHash;
      await confirmTips(nodes.slice(0, -1), blockCount, connectedTip);
      const isolated = tailNode.getChainInfo();
      partitionedNodeHeight = isolated.tipHeight;
      partitionedTipHash = isolated.tipHash;
      isolatedPeerCount = isolated.peerCount;
      if (isolated.peerCount !== 0 || isolated.tipHeight !== firstSegment || isolated.tipHash !== firstTip) {
        throw new Error("isolated tail did not retain the split checkpoint");
      }
      links[links.length - 1] = connectToPeers(tailNode, [url(basePort + nodeCount - 2)], { retryMs: 250 });
      await confirmTips(nodes, blockCount, connectedTip);
      if (tailNode.peerCount() !== 1) throw new Error("tail did not reconnect to its neighbor");
    }

    const finalTips = nodes.map(node => node.getChainInfo());
    const finalTipHash = finalTips[0]!.tipHash;
    const allNodesAgree = finalTips.every(info => info.tipHeight === blockCount && info.tipHash === finalTipHash);
    const evidence = {
      schemaVersion: "jgc-solo-soak/v2",
      mode: "simnet",
      hosts: 1,
      genesisHash: hashBlockHeader(genesis.header),
      headerClock: fixtureTime ? "synthetic" : "wall",
      fixtureIntervalSec: fixtureTime ? TARGET_BLOCK_INTERVAL_SECONDS : null,
      productionPauseMs: PRODUCTION_INTERVAL_MS,
      startedAt,
      completedAt: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - startedMs),
      nodes: nodeCount,
      blocksRequested: blockCount,
      blocksProduced: producer.getChainInfo().tipHeight,
      topology: "line",
      partition: {
        exercised: partitioned,
        isolatedNodeHeight: partitionedNodeHeight,
        splitHeight: firstSegment,
        splitHash: firstTip,
        isolatedTipHash: partitionedTipHash,
        isolatedPeerCount,
        firstSegmentSynced: true,
        reconnectSynced: partitioned && allNodesAgree,
      },
      allNodesAgree,
      finalTips,
      releaseBoundary: "Single-host simulation only. No real-cadence, multi-host, useful-work or launch credit.",
    };
    writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
    console.log(`[SoloSoak] ${allNodesAgree ? "PASS" : "FAIL"}: ${nodeCount} nodes, ${blockCount} blocks`);
    console.log(`[SoloSoak] Wrote evidence to ${outputPath}`);
    if (!allNodesAgree) process.exitCode = 1;
  } finally {
    for (const link of links) link.close();
    for (const server of servers) await server.close();
    for (const store of scratch) store.close();
  }
}

main().catch((error: unknown) => {
  console.error("[SoloSoak] FATAL:", error);
  process.exitCode = 1;
});
