import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { explorerSnapshot } from "../../dist/network/public-testnet-api.js";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { JGCNode } from "../../dist/network/node.js";
import { startP2PServer } from "../../dist/network/transport.js";
import { DEFAULT_MINERS, makeContribution } from "../../dist/sim/harness.js";
import { MessageType as MT } from "../../dist/types/index.js";
import { observe, privateSeed, testNode, watchClock } from "./observer.mjs";

console.log = console.warn = console.error = console.debug = () => {};

test("legacy explorer data stays aggregate on disk and off the console", async t => {
  const seed = testNode();
  const row = explorerSnapshot(seed, new DesignatedBlockProducer(seed));
  const marker = "synthetic-private-marker";
  delete row.epoch.participantCount;
  delete row.epoch.recordedParticipationWeight;
  row.epoch.participants = [{ address: marker, participationWeight: 2 }];
  row.epoch.totalParticipationWeight = 2;
  row.recentBlocks[0].participants = [marker];
  row.producer = { lastError: marker };
  const dir = mkdtempSync(join(tmpdir(), marker));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer((_, res) => res.end(JSON.stringify(row)));
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/explorer";
  const cli = fileURLToPath(new URL("../../dist/scripts/collect-soak-evidence.js", import.meta.url));
  const collect = () => promisify(execFile)(process.execPath, [
    cli, "--url", url, "--output", "report.json", "--append", "history.jsonl",
  ], { cwd: dir, timeout: 20000 });
  const { stdout, stderr } = await collect();
  const read = file => readFileSync(join(dir, file), "utf8");
  const report = read("report.json");
  const history = read("history.jsonl");
  assert.deepEqual(JSON.parse(history), JSON.parse(report));
  assert.equal(JSON.parse(report).report.observed.participantCount, 1);
  for (const value of [marker, url]) assert.ok(!(stdout + stderr + report + history).includes(value));
  row.tipHash = marker;
  await assert.rejects(collect(), e => e.code === 2 && !(e.stderr + e.stdout).includes(marker));
  assert.equal(read("report.json"), report);
  assert.equal(read("history.jsonl"), history);
});

async function local(run, seed = testNode()) {
  const server = await startP2PServer(seed, 0);
  try { await run(seed, { url: "ws://127.0.0.1:" + server.port, duration: 250 }); }
  finally { await server.close(); }
}

async function block(seed) {
  const height = seed.getChainInfo().tipHeight + 1;
  for (const miner of DEFAULT_MINERS) {
    assert.ok((await seed.broadcastComputeProof(makeContribution(miner, height))).ok);
  }
  assert.equal((await new DesignatedBlockProducer(seed).tickNow())?.header.height, height);
}

test("stationary chain, two handshakes, matching replies, no outgoing work or discovery", async () => {
  const received = [];
  class RecordingSeed extends JGCNode {
    async processMessage(id, msg) {
      received.push(msg.type);
      await super.processMessage(id, msg);
    }
  }
  await local(async (_seed, args) => {
    const messages = [];
    const result = await observe({ ...args, say: text => messages.push(text) });
    assert.equal(result.blocks, 0);
    assert.equal(received.filter(type => type === MT.VERSION).length, 2);
    assert.equal(received.filter(type => type === MT.PING).length, 2);
    assert.deepEqual(new Set(received), new Set([MT.VERSION, MT.VERACK, MT.PING]));
    assert.doesNotMatch(JSON.stringify({ messages, result }), /127\.0\.0\.1|wss?:|[a-z]:\\|[0-9a-f]{64}|@/i);
  }, testNode(undefined, RecordingSeed));
});

test("catch-up and offline restart are excluded from fresh block count", async () => {
  await local(async (seed, args) => {
    await block(seed);
    let advancing;
    const result = await observe({ ...args, duration: 1000, say(text) {
      if (text.startsWith("Watching")) advancing = block(seed);
    } });
    await advancing;
    assert.deepEqual(result, { minutes: 1000 / 60_000, from: 1, to: 2, blocks: 1 });
  });
});

test("wrong checkpoint and stale seed stop before the watch", async () => {
  await local(async (_seed, args) => {
    await assert.rejects(observe({ ...args, localAnchor: { height: 0, hash: "0".repeat(64) } }), /mismatch/);
  });
  await local(async (_seed, args) => {
    await assert.rejects(observe({ ...args, localAnchor: { height: 1 } }), /behind/);
  });
});

test("a socket without handshake, or a stale ping reply, cannot pass", async () => {
  class Silent extends JGCNode {
    connectPeer() { return false; }
  }
  await local(async (_seed, args) => {
    await assert.rejects(observe({ ...args, handshakeMs: 200 }), /handshake/);
  }, testNode(undefined, Silent));
  class Stale extends JGCNode {
    async processMessage(id, msg) {
      if (msg.type === MT.PING) msg.payload.nonce = -1;
      await super.processMessage(id, msg);
    }
  }
  await local(async (_seed, args) => {
    await assert.rejects(observe({ ...args, replyMs: 200 }), /responding/);
  }, testNode(undefined, Stale));
});

test("disconnect, cancellation and time gaps cannot complete a watch", async () => {
  await local(async (seed, args) => {
    let peer;
    seed.on("peer:connect", info => { peer = info.peerId; });
    await assert.rejects(observe({ ...args, say(text) {
      if (text.startsWith("Watching")) seed.disconnectPeer(peer);
    } }), /lost/);
  });
  await local(async (_seed, args) => {
    const controller = new AbortController();
    await assert.rejects(observe({ ...args, signal: controller.signal, say(text) {
      if (text.startsWith("Watching")) controller.abort();
    } }), /Stopped/);
  });
  const elapsed = watchClock(100, 0);
  assert.equal(elapsed(600, 500), 500);
  assert.throws(() => elapsed(35_600, 35_500), /Timing gap/);
  assert.throws(() => elapsed(35_600, 750), /Timing gap/);
});

test("live prompt rejects unsafe input and never prints a pasted address or a success line", () => {
  assert.equal(privateSeed("wss://seed.example/path"), "wss://seed.example/path");
  for (const url of ["ws://127.0.0.1:1234", "https://seed.example", "wss://user:secret@seed.example",
    "wss://seed.example/?token=secret", "wss://seed.example/#secret", "wss://seed.example/\n"]) {
    assert.throws(() => privateSeed(url));
  }
  const cli = fileURLToPath(new URL("./start.mjs", import.meta.url));
  for (const input of ["2\n10\nNO\n", "2\n10\nYES\nwss://secret@seed.example\n", "2\n10\nYES\nws://127.0.0.1:1234\n"]) {
    const run = spawnSync(process.execPath, [cli], { input, encoding: "utf8", timeout: 10_000 });
    assert.equal(run.status, 1);
    assert.doesNotMatch(run.stdout + run.stderr, /secret|127\.0\.0\.1|\.example|Checking the seed|Watch complete|Optional private/);
  }
});
