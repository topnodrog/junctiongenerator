import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { TESTNET_GENESIS_HASH as genesis } from "../../dist/config/networks.js";
import { dialPeer, startP2PServer } from "../../dist/network/transport.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { pqAddressFromPublicKey, pqGenerateKeyPair } from "../../dist/crypto/pq-signatures.js";
import { generateContribution } from "../../dist/miner/miner.js";
import { ComputeTaskType, MessageType as MT } from "../../dist/types/index.js";
import { answer, checkAnchor, commitment, createRound, invite, parseInvite, parseAnswer, parseRound, review, work } from "./batch.mjs";
import { coordinate } from "./operator.mjs";
import { privateSeed, rehearse, run, testNode } from "./network.mjs";

// No peer or key material in test output, even for intentionally bad replies.
console.log = console.warn = console.error = () => {};
const make = (round, slot, node) => work(round, slot, node.getChainInfo(), node.getCurrentDifficultyBits());
const winners = {
  connect: "packages/jgc-node/docs/RUN-A-NODE.md", recover: "packages/jgc-node/docs/WALLET-RECOVERY.md",
  work: "docs/mainnet/ASSIGNED_WORK.md", privacy: "docs/mainnet/SHIELDED_PAYMENTS_V3_DESIGN.md",
  review: "docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md", launch: "docs/mainnet/GATE_CLOSURE_PROTOCOL.md",
};

test("two to five loopback workers, producer and fresh reviewer agree after restart", async () => {
  for (const count of [2, 3, 4, 5]) {
    const report = await rehearse(count);
    assert.deepEqual([report.complete, report.verified, report.guides, report.scores], [true, count, 29, 174]);
    assert.deepEqual(report.best, winners);
    assert.doesNotMatch(JSON.stringify(report), /127\.0\.0\.1|1QGC|[0-9a-f]{64}|@|wss?:|[a-z]:\\/i);
  }
});

test("missing workers stay missing, even when another slot sends two answers", async () => {
  const round = createRound(5, 0, genesis);
  const node = testNode();
  const jobs = [1, 2, 3, 4].map(i => make(round, i, node));
  for (const j of jobs) assert.ok((await node.broadcastComputeProof(j.receipt)).ok);
  const block = await new DesignatedBlockProducer(node).tickNow();
  const lines = jobs.map(j => answer(j, block));
  assert.deepEqual(review(node, round, lines), { complete: false, verified: 4, missing: [5], guides: 24, scores: 144 });
  assert.throws(() => review(node, round, [...lines, lines[0]]), /Duplicate/);
  assert.throws(() => review(node, round, [lines[0].replace(/^A1\.1/, "A1.5")]), /does not match/);
  assert.throws(() => review(node, createRound(5, 0, genesis), lines), /does not match/);
  assert.throws(() => review(node, round, [lines[0] + ".1"]), /does not match/);
  assert.throws(() => review(node, round, [lines[0].replace(parseAnswer(lines[0]).task, "0".repeat(64))]), /Signed receipt/);
  assert.throws(() => review(node, round, [lines[0].replace(parseAnswer(lines[0]).block, "0".repeat(64))]), /replaced/);
  assert.throws(() => review(testNode(), round, lines), /missing or replaced/);
  assert.throws(() => answer(make(round, 5, testNode()), block), /No matching/);
  const receipt = node.getBlockAtHeight(1).computeProofs[0];
  receipt.signature = "0".repeat(receipt.signature.length);
  assert.throws(() => review(node, round, lines), /Signed receipt/);
});

test("two distinct blocks count, an old or untrusted checkpoint does not", async () => {
  const node = testNode();
  const producer = new DesignatedBlockProducer(node);
  const round = createRound(2, 0, genesis);
  const lines = [];
  for (const slot of [2, 1]) {
    const job = make(round, slot, node);
    assert.ok((await node.broadcastComputeProof(job.receipt)).ok);
    lines.push(answer(job, await producer.tickNow()));
  }
  assert.deepEqual(review(node, round, lines).best, winners);
  assert.throws(() => checkAnchor(node, createRound(2, 1, "0".repeat(64))), /mismatch/);
  assert.throws(() => work(round, 1, { tipHeight: 6 }, 0), /six-block/);
  assert.throws(() => make(round, 3, node), /assigned number/);
});

test("an invitation covers only its assigned slot and round", async () => {
  const group = createRound(2, 0, genesis);
  const one = parseInvite(invite(group, 1));
  const node = testNode();
  assert.ok(!one.code.includes(group.code.split(".").at(-1)));
  assert.throws(() => make(one, 2, node), /Invitation/);
  assert.throws(() => parseInvite(group.code), /invitation/);
  assert.throws(() => parseRound(one.code), /Invalid round/);
  assert.throws(() => parseInvite(one.code.replace("W1.1.", "W1.5.")), /outside the round/);
  const wrong = parseInvite(one.code.replace("W1.1.", "W1.2."));
  const jobs = [make(one, 1, node), make(wrong, 2, node)];
  for (const job of jobs) assert.ok((await node.broadcastComputeProof(job.receipt)).ok);
  const block = await new DesignatedBlockProducer(node).tickNow();
  const good = answer(jobs[0], block);
  assert.deepEqual(review(node, group, [good]), review(node, one, [good]));
  assert.throws(() => review(node, group, [good, answer(jobs[1], block)]), /does not match/);
});

test("a signed wrong score and a signer reused in a later block both fail", async () => {
  const round = createRound(2, 0, genesis);
  const node = testNode();
  const producer = new DesignatedBlockProducer(node);
  const { publicKey, privateKey } = pqGenerateKeyPair();
  const identity = { publicKey, secretKey: privateKey, minerAddress: pqAddressFromPublicKey(publicKey),
    circuitId: "PQ_CIRCUIT_COMMERCIAL_V1", taskType: ComputeTaskType.COMMERCIAL };
  async function submit(slot, alter = false) {
    const job = make(round, slot, node);
    if (alter) job.values[0]++;
    const task = commitment(round, slot, job.values, job.height, node.getChainInfo().tipHash, publicKey);
    job.receipt = generateContribution(identity, job.receipt.proof.tflopsWeight, job.height, job.height, task);
    assert.ok((await node.broadcastComputeProof(job.receipt)).ok);
    return answer(job, await producer.tickNow());
  }
  const altered = await submit(1, true);
  assert.throws(() => review(node, round, [altered]), /Scores did not reproduce/);
  const good = [await submit(1), await submit(2)];
  for (const line of good) assert.equal(review(node, round, [line]).verified, 1);
  assert.throws(() => review(node, round, good), /Repeated signing key/);
  assert.throws(() => generateContribution(identity, 1, 1, 1, "abc"), /invalid task commitment/);
});

test("one local admission without an actual block never produces an answer", async () => {
  const seed = testNode();
  const server = await startP2PServer(seed, 0);
  try {
    const args = { round: createRound(2, 0, genesis), url: "ws://127.0.0.1:" + server.port, slot: 1 };
    await assert.rejects(run({ ...args, timeout: 1250 }), /No matching block/);
    assert.equal(seed.getPendingProofs().length, 1);
    await assert.rejects(run({ ...args, signal: AbortSignal.abort() }), /Stopped/);
  } finally { await server.close(); }
});

async function shareRelay(count, sizes) {
  const relay = testNode(), observer = testNode();
  const receive = relay.processMessage.bind(relay);
  let discovery = 0;
  relay.processMessage = (id, msg) => {
    if (msg.type === MT.GETADDR || msg.type === MT.ADDR || (msg.type === MT.VERSION && msg.payload.listenUrl)) discovery++;
    return receive(id, msg);
  };
  let peak = 0;
  relay.on("peer:connect", () => { peak = Math.max(peak, relay.peerCount()); });
  const server = await startP2PServer(relay, 0);
  const round = createRound(count, 0, genesis);
  const opts = { round, url: "ws://127.0.0.1:" + server.port, timeout: 10_000 };
  const jobs = [];
  try {
    await dialPeer(observer, opts.url);
    const tip = await coordinate({ ...opts, singleDial: true }, slots => {
      assert.ok(slots.length <= 2, "Leave room for the observer and operator");
      // Wait for the previous group to disconnect and return its answers.
      const previous = Promise.all(jobs);
      for (const slot of slots) {
        const job = previous.then(() => run({ ...opts, slot, round: parseInvite(invite(round, slot)) }));
        jobs.push(job);
        job.catch(() => {}); // Observed together below.
      }
    });
    const lines = (await Promise.all(jobs)).map(r => r.reply);
    assert.equal(peak, 4);
    assert.equal(relay.getChainInfo().tipHash, tip.tipHash);
    assert.equal(tip.tipHeight, sizes.length);
    assert.deepEqual(sizes.map((_, i) => relay.getBlockAtHeight(i + 1).computeProofs.length), sizes);
    const { result } = await run({ ...opts, lines });
    assert.equal(result.verified, count);
    assert.equal(result.scores, 174);
    assert.deepEqual(result.best, winners);
    assert.equal(observer.verifiedOutboundPeerCount(), 1);
    assert.equal(observer.getChainInfo().tipHash, tip.tipHash);
    assert.equal(discovery, 0);
  } finally { await server.close(); await Promise.allSettled(jobs); }
}

for (const [count, sizes] of [[2, [2]], [3, [2, 1]], [4, [2, 2]], [5, [2, 2, 1]]]) {
  test(`standing observer, separate operator and ${count} workers share a relay`, () => shareRelay(count, sizes));
}

test("the operator refuses missing, foreign and stale work, plus a lost relay", async () => {
  for (const mode of ["missing", "foreign", "stale", "lost"]) {
    const relay = testNode();
    const round = createRound(2, 0, genesis);
    const foreign = make(createRound(2, 0, genesis), 1, relay);
    if (mode === "stale") {
      assert.ok((await relay.broadcastComputeProof(foreign.receipt)).ok);
      await new DesignatedBlockProducer(relay).tickNow();
    }
    const server = await startP2PServer(relay, 0);
    const initial = relay.getChainInfo().tipHash;
    let ready = false, closing;
    try {
      const p = coordinate({ round, url: "ws://127.0.0.1:" + server.port, timeout: 1200 }, () => {
        ready = true;
        if (mode === "lost") closing = server.close();
        if (mode === "foreign") void relay.broadcastComputeProof(foreign.receipt);
      });
      await assert.rejects(p, { missing: /Missing work/, foreign: /Unexpected receipt/, stale: /advanced/, lost: /Peer or chain/ }[mode]);
      assert.equal(ready, mode !== "stale");
      assert.equal(relay.getChainInfo().tipHash, initial);
    } finally { await (closing ?? server.close()); }
  }
});

test("bad input fails before dialing and rejected values stay private", () => {
  assert.equal(privateSeed("wss://seed.invalid/route"), "wss://seed.invalid/route");
  for (const seed of ["ws://example.org", "wss://u:p@example.org", "wss://example.org/?secret=key",
    "wss://example.org/#id", "wss://host:99999", "wss://host\\@other"]) assert.throws(() => privateSeed(seed));
  const { code } = createRound(2, 1, "2".repeat(64));
  for (const text of [code + " ", code.toUpperCase(), "x".repeat(900), code.replace("G1.2.", "G1.6.")])
    assert.throws(() => parseRound(text));
  for (const text of ["", "A1.2.2", ".", ".14".repeat(300)]) assert.throws(() => parseAnswer(text));
  const entry = fileURLToPath(new URL("./start.mjs", import.meta.url));
  const proc = spawnSync(process.execPath, [entry], {
    input: ["3", invite(parseRound(code), 1), "wss://secret.invalid", "no", ""].join("\n"), encoding: "utf8",
  });
  assert.equal(proc.status, 1);
  assert.match(proc.stdout, /Stopped before connecting/);
  assert.ok(!proc.stdout.includes(code) && !proc.stdout.includes("secret.invalid") && !proc.stderr);
});
