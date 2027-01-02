/**
 * Run a repeatable, operator-only multi-node soak on simnet.
 *
 * This deliberately uses the real WebSocket transport and node validation
 * pipeline, but the simnet verifier and zero-value transactions. It creates a
 * five-node line, mines on node A, partitions the tail, then reconnects it and
 * verifies catch-up. The resulting JSON is evidence for local rehearsal only;
 * it cannot satisfy the independent-security or production-proof gates.
 */

import { createHash, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { decodeDifficultyBitsExact, DIFFICULTY_SCALE, RETARGET_WINDOW_BLOCKS } from "../consensus/emission.js";
import { hashBlockHeader } from "../consensus/block.js";
import { dirname, resolve } from "node:path";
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

export function soakOptions(args: string[]) {
  const { tokens, values } = parseArgs({ args, tokens: true, options: {
    blocks: { type: "string" }, nodes: { type: "string" }, "base-port": { type: "string" }, output: { type: "string" },
  } });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option" || seen.has(token.name)) throw Error("Expected each option once");
    seen.add(token.name);
  }
  function count(raw: string | undefined, fallback: number, maximum: number) {
    if (raw === undefined) return fallback;
    if (!/^[1-9][0-9]*$/.test(raw) || Number(raw) > maximum) throw Error("Invalid soak count or port");
    return Number(raw);
  }
  if (values.output !== undefined && !values.output.trim()) throw Error("Missing output path");
  const nodeCount = count(values.nodes, DEFAULT_NODES, MAX_NODES);
  return {
    nodeCount,
    blockCount: count(values.blocks, DEFAULT_BLOCKS, MAX_BLOCKS),
    basePort: count(values["base-port"], DEFAULT_BASE_PORT, 65_536 - nodeCount),
    output: values.output ?? ".tmp/solo-soak/" + randomUUID() + ".json",
  };
}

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

class RejectedBlock extends Error {
  constructor(readonly height: number, readonly offeredMicros: string, readonly requiredMicros: string) {
    super("Local block rejected");
  }
}

async function produceUntil(node: JGCNode, targetHeight: number): Promise<void> {
  for (let height = node.getChainInfo().tipHeight + 1; height <= targetHeight; height++) {
    await sleep(PRODUCTION_INTERVAL_MS);
    for (const miner of DEFAULT_MINERS) {
      const admission = await node.broadcastComputeProof(makeContribution(miner, height));
      if (!admission.ok) throw new Error("Contribution rejected");
    }
    const block = node.buildBlockCandidate();
    const accepted = await node.submitBlock(block);
    if (!accepted.ok) {
      const offered = block.computeProofs.reduce((sum, c) => sum + BigInt(c.proof.tflopsWeight), 0n);
      throw new RejectedBlock(height, String(offered * DIFFICULTY_SCALE), String(decodeDifficultyBitsExact(block.header.difficultyBits)));
    }
  }
}

// Use accepted headers only. The first interval includes the time since simnet genesis.
function windows(node: JGCNode) {
  const result = [];
  for (let h = RETARGET_WINDOW_BLOCKS; h <= node.getChainInfo().tipHeight; h += RETARGET_WINDOW_BLOCKS) {
    const first = node.getBlockAtHeight(h - RETARGET_WINDOW_BLOCKS)!.header;
    const last = node.getBlockAtHeight(h)!.header;
    const nextBits = node.getBlockAtHeight(h + 1)?.header.difficultyBits ?? node.getCurrentDifficultyBits();
    result.push({ height: h, headerSeconds: last.timestamp - first.timestamp,
      nextTargetMicros: String(decodeDifficultyBitsExact(nextBits)) });
  }
  return result;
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

async function rehearse({ nodeCount, blockCount, basePort }: ReturnType<typeof soakOptions>) {
  const nodes: JGCNode[] = [];
  const servers: P2PServer[] = [];
  const links: PeerLinks[] = [];
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();
  const url = (port: number): string => `ws://127.0.0.1:${port}`;
  const measured = () => ({
    mode: "simnet", startedAt, completedAt: new Date().toISOString(), elapsedMs: Math.round(performance.now() - startedMs),
    genesisHash: nodes[0] && hashBlockHeader(nodes[0].getBlockAtHeight(0)!.header),
    pauseMs: PRODUCTION_INTERVAL_MS, retargetBlocks: RETARGET_WINDOW_BLOCKS,
    nodes: nodeCount, blocksRequested: blockCount, blocksProduced: nodes[0]?.getChainInfo().tipHeight ?? 0,
    producerWindows: nodes[0] ? windows(nodes[0]) : [],
  });
  let phase = "startup";
  try {
    const genesis = makeGenesisBlock();
    for (let i = 0; i < nodeCount; i++) nodes.push(new JGCNode(config(basePort + i), genesis));
    phase = "connect";
    for (let index = 0; index < nodes.length; index++) {
      servers.push(await startP2PServer(nodes[index]!, basePort + index, "127.0.0.1"));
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
    phase = "before-split";
    await produceUntil(producer, firstSegment);
    const firstTip = producer.getChainInfo().tipHash;
    await confirmTips(nodes, firstSegment, firstTip);

    let partitionedNodeHeight = firstSegment;
    let partitionedTipHash = firstTip;
    let isolatedPeerCount: number | null = null;
    if (partitioned) {
      phase = "isolate";
      const tailNode = nodes.at(-1)!;
      links.at(-1)!.close();
      if (!await waitFor(() => tailNode.peerCount() === 0)) throw new Error("tail did not disconnect");

      phase = "after-split";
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
      phase = "reconnect";
      links[links.length - 1] = connectToPeers(tailNode, [url(basePort + nodeCount - 2)], { retryMs: 250 });
      await confirmTips(nodes, blockCount, connectedTip);
      if (tailNode.peerCount() !== 1) throw new Error("tail did not reconnect to its neighbor");
    }

    const finalTips = nodes.map(node => node.getChainInfo());
    const finalTipHash = finalTips[0]!.tipHash;
    const allNodesAgree = finalTips.every(info => info.tipHeight === blockCount && info.tipHash === finalTipHash);
    if (!allNodesAgree) throw Error("Final tips differ");
    return {
      schemaVersion: "jgc-solo-soak/v1", outcome: "passed" as const, ...measured(),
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
      releaseBoundary: "Local simnet evidence only; production proof, economics, fork-choice, and independent review remain required.",
    };
  } catch (error) {
    return {
      schemaVersion: "jgc-solo-soak-failure/v1", outcome: "failed" as const, ...measured(), phase,
      rejectedBlock: error instanceof RejectedBlock ? {
        height: error.height, offeredMicros: error.offeredMicros, requiredMicros: error.requiredMicros,
      } : undefined,
      lastTips: nodes.map(node => {
        const { tipHeight, tipHash } = node.getChainInfo();
        return { tipHeight, tipHash };
      }),
    };
  } finally {
    for (const link of links) link.close();
    for (const server of servers) await server.close();
  }
}

// Claim a new file before opening sockets. An interrupted write is never a prior run's success.
export async function runSoloSoak(args: string[]) {
  const options = soakOptions(args);
  const output = resolve(options.output);
  mkdirSync(dirname(output), { recursive: true });
  const fd = openSync(output, "wx", 0o600);
  try {
    const result = await rehearse(options);
    const json = JSON.stringify(result, null, 2) + "\n";
    writeFileSync(fd, json);
    fsyncSync(fd);
    return { result, digest: createHash("sha256").update(json).digest("hex"), output: options.output };
  } finally { closeSync(fd); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    setQuantumVerifierMode("simnet");
    await loadVerifierWasm({ mode: "simnet" });
    const { result, digest, output } = await runSoloSoak(process.argv.slice(2));
    console.log("[SoloSoak]", result.outcome, result.blocksProduced, "of", result.blocksRequested, "blocks");
    if (/^\.tmp\/solo-soak\/[a-f0-9-]{36}\.json$/.test(output)) {
      console.log("[SoloSoak]", output);
    }
    console.log("[SoloSoak] Report SHA-256", digest);
    if (result.outcome === "failed") {
      console.error("[SoloSoak] Stopped during", result.phase);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error((error as NodeJS.ErrnoException)?.code === "EEXIST"
      ? "[SoloSoak] Output already exists. Use a new report file."
      : "[SoloSoak] No verified result. Check options and use a new writable output file.");
    process.exitCode = 1;
  }
}
