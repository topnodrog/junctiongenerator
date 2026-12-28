// A single-host, wallet-free rehearsal. Only the archived guide block represents useful work.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { hashBlockHeader } from "../../dist/consensus/block.js";
import { BLOCKS_PER_EPOCH, getCumulativeSupply } from "../../dist/consensus/emission.js";
import { dialPeer, startP2PServer } from "../../dist/network/transport.js";
import { DEFAULT_MINERS, makeContribution } from "../../dist/sim/harness.js";
import { testNode } from "./network.mjs";
import { read, verifiedReplay } from "./replay.mjs";

const boundary = n => n * BLOCKS_PER_EPOCH - 1;
const blockAt = (node, height) => hashBlockHeader(node.getBlockAtHeight(height).header);

async function advance(node, end, branch) {
  for (let h = node.getChainInfo().tipHeight + 1; h <= end; h++) {
    for (const miner of DEFAULT_MINERS) {
      assert.ok((await node.broadcastComputeProof(makeContribution(miner, h, branch))).ok);
    }
    assert.ok((await node.submitBlock(node.buildBlockCandidate())).ok);
  }
}

async function until(test) {
  const deadline = performance.now() + 120000;
  while (!test()) {
    assert.ok(performance.now() < deadline);
    await sleep(50);
  }
}

async function sync(source, ...readers) {
  const server = await startP2PServer(source, 0, "127.0.0.1");
  try {
    for (const reader of readers) await dialPeer(reader, "ws://127.0.0.1:" + server.port);
    await until(() => readers.every(node => node.verifiedOutboundPeerCount() === 1 &&
      node.getChainInfo().tipHash === source.getChainInfo().tipHash));
  } finally { await server.close(); }
  await until(() => [source, ...readers].every(node => node.peerCount() === 0));
}

async function rehearse(dir, bytes, digest) {
  const start = performance.now();
  const { block, blockHash, result } = await verifiedReplay(bytes, digest);
  const checkpoints = [];
  const checkpoint = (epoch, ...nodes) => {
    const height = boundary(epoch);
    const hash = nodes[0].getChainInfo().tipHash;
    const issuance = getCumulativeSupply(height + 1);
    for (const node of nodes) {
      const tip = node.getChainInfo();
      assert.ok(tip.peerCount === 0 && tip.tipHeight === height && tip.tipHash === hash);
      assert.equal(blockAt(node, 1), blockHash);
      assert.equal(node.getEpochState().pendingRewardPool, 0n);
      let unspent = 0n;
      for (const { entry } of node.getUTXOSet().entries()) unspent += entry.value;
      assert.equal(unspent, issuance);
    }
    const point = { height, hash, nodes: nodes.length, issuedAtoms: String(issuance) };
    checkpoints.push(point);
    return point;
  };
  const seed = testNode();
  assert.ok((await seed.submitBlock(block)).ok);
  await advance(seed, boundary(1), "shared");
  const [a, b, backup, restore] = ["a", "b", "backup", "restore"].map(name => join(dir, name));
  const first = testNode(a), second = testNode(b);
  await sync(seed, first, second);
  const split = checkpoint(1, seed, first, second);
  // The original source is now gone. Preserve a disconnected copy for a later restore.
  cpSync(a, backup, { recursive: true, force: false, errorOnExist: true });
  const winner = testNode(a), isolated = testNode(b);
  const forkHeight = split.height + 1;
  await advance(isolated, forkHeight, "isolated");
  const displaced = blockAt(isolated, forkHeight);
  await advance(winner, boundary(2), "longer");
  assert.notEqual(displaced, blockAt(winner, forkHeight));
  assert.equal(isolated.getChainInfo().tipHash, displaced);
  await sync(winner, isolated);
  const restarted = testNode(b);
  checkpoint(2, winner, restarted);
  const replacement = blockAt(restarted, forkHeight);
  assert.equal(replacement, blockAt(winner, forkHeight));

  await advance(restarted, boundary(3), "restarted");
  cpSync(backup, restore, { recursive: true, force: false, errorOnExist: true });
  const restored = testNode(restore);
  assert.equal(restored.getChainInfo().tipHash, split.hash);
  await sync(restarted, restored, winner);
  checkpoint(3, restarted, restored, winner);
  await advance(restored, boundary(4), "restored");
  await sync(restored, restarted, winner);
  checkpoint(4, testNode(restore), testNode(b), testNode(a));
  const report = { mode: "single-host loopback simulation", guideSha256: digest, blockHash, scores: result.scores,
    forkHeight, displaced, replacement, checkpoints, elapsedMs: Math.round(performance.now() - start) };
  return { result, report };
}

export async function recover(bytes, digest) {
  const dir = mkdtempSync(join(tmpdir(), "jg-guide-recovery-"));
  try { return await rehearse(dir, bytes, digest); }
  finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log = console.debug = console.info = console.warn = console.error = () => {};
  try {
    const record = new URL("../../../../docs/evidence/guide-pilot/guide-replay.json", import.meta.url);
    const digest = "836ceb4a1f1d8c1b323963a3b251a543cc9cf09bda0bd1a4691d5305f3444eeb";
    const { report } = await recover(read(record, 128 * 1024), digest);
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch {
    process.stderr.write("Guide recovery failed. No successful rehearsal recorded.\n");
    process.exitCode = 1;
  }
}
