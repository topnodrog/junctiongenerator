import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { work } from "./batch.mjs";
import { testNode } from "./network.mjs";
import { collect, hash, hostedRound, publicBatch, read, replay } from "./replay.mjs";
import { recoverCopies } from "./storage.mjs";

console.debug = console.log = console.warn = console.info = console.error = () => {};
const context = { revision: "ab".repeat(20), id: "73", attempt: "2" };
const round = hostedRound(context);
const node = testNode();
const batches = [1, 2, 3].map(slot =>
  publicBatch(work(round, slot, node.getChainInfo(), node.getCurrentDifficultyBits())));

test("the archived hosted calculation survives losing each encrypted copy and replays with its published checksum", async () => {
  const record = read(new URL("../../../../docs/evidence/guide-pilot/guide-replay.json", import.meta.url), 128 * 1024);
  const restored = await recoverCopies(record);
  assert.ok(restored.equals(record));
  const result = await replay(restored, "836ceb4a1f1d8c1b323963a3b251a543cc9cf09bda0bd1a4691d5305f3444eeb");
  assert.equal(result.revision, "c11f6b9602b8ea354ac57b1e1a8534f59935c9ac");
  assert.deepEqual(result.missing, []);
  assert.equal(Object.keys(result.best).length, 6);
});

test("three separate assignments reproduce the exact isolated block, all scores and recommendations", async () => {
  const { bytes, result } = await collect(context, batches);
  assert.deepEqual(batches.map(b => b.values.length), [60, 60, 54]);
  assert.equal(result.guides, 29);
  assert.equal(result.scores, 174);
  assert.deepEqual(await replay(bytes, hash(bytes)), result);
  assert.doesNotMatch(bytes.toString(), /privateKey|secretKey|minerAddress|1QGC|wss?:|127\.0\.|@|G1\.|W1\.|A1\./i);
  await assert.rejects(replay(bytes, "0".repeat(64)), /hash/);
  // A locally recomputed checksum must not make a changed result valid.
  for (const edit of [
    rec => { rec.blockHash = "f".repeat(64); },
    rec => { rec.batches[2].values[0]++; },
    rec => { rec.batches[1].signature = "00"; },
    rec => { rec.batches[0].other = "extra"; },
    rec => { rec.attempt = "1"; },
    rec => { rec.revision = "00".repeat(20); },
    rec => { rec.id = "74"; },
    rec => { rec.extra = "unverified"; },
  ]) {
    const alternate = JSON.parse(bytes);
    edit(alternate);
    const changed = Buffer.from(JSON.stringify(alternate) + "\n");
    await assert.rejects(replay(changed, hash(changed)));
  }
});

test("unavailable, repeated, switched or extra assignments fail closed", async () => {
  const [a, b, c] = batches;
  for (const jobs of [[a, b], [a, b, b], [b, a, c], [a, b, c, c], [a, b, { ...c, values: [] }]]) {
    await assert.rejects(collect(context, jobs));
  }
  assert.throws(() => hostedRound({ ...context, id: "elsewhere" }));
  assert.throws(() => hostedRound({ ...context, attempt: 1 }));
});

test("the standalone reader prints only the recomputed summary and fails with the wrong digest", async t => {
  const dir = mkdtempSync(join(tmpdir(), "jg-ci-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(dir, "guide-replay.json");
  const { bytes } = await collect(context, batches);
  writeFileSync(file, bytes);
  const cli = fileURLToPath(new URL("./replay.mjs", import.meta.url));
  const check = digest => spawnSync(process.execPath, [cli, file, digest], { encoding: "utf8", timeout: 15000 });
  const pass = check(hash(bytes));
  assert.equal(pass.status, 0);
  assert.match(pass.stdout, /"scores": 174/);
  assert.doesNotMatch(pass.stdout + pass.stderr, /[0-9a-f]{64}|127\.0\.|wss?:|@|publicKey|signature/);
  const fail = check("1".repeat(64));
  assert.equal(fail.status, 1);
  assert.equal(fail.stdout, "");
  assert.match(fail.stderr, /^Replay failed/);
});
