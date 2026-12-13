import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { setQuantumVerifierMode } from "../dist/crypto/pq.js";
import { combine, score, signBatch } from "./guide-work.mjs";

test("public search needs both signed, reproducible batches from the same run", async () => {
  setQuantumVerifierMode("simnet");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const context = { commit, run: "1", attempt: "1" };
  const results = ["Linux", "Windows"].map(os => signBatch(score(context, os)));
  const report = await combine(context, results);
  assert.equal(report.isolatedTestnet.height, 1);
  assert.deepEqual(await combine(context, results, undefined, report.isolatedTestnet.timestamp), report);
  assert.equal(report.receipts.length, 2);
  assert.equal(report.scores, report.receipts.reduce((n, r) => n + r.documents, 0) * Object.keys(report.guides).length);
  assert.doesNotMatch(JSON.stringify(report), /1QGC|publicKey|privateKey|signature|minerAddress|hostname|seedUrl|participant/i);
  assert.doesNotMatch(JSON.stringify(results), /"privateKey":|"minerAddress":|"secretKey":/);
  await assert.rejects(combine(context, results.slice(1)));
  await assert.rejects(combine(context, [results[0], results[0]]));
  await assert.rejects(combine({ ...context, attempt: "2" }, results));
  const changed = structuredClone(results[0].batch);
  changed.documents[0].scores[0]++;
  await assert.rejects(combine(context, [signBatch(changed), results[1]]), /did not reproduce/);
  results[0].signature = results[1].signature;
  await assert.rejects(combine(context, results), /receipt rejected/);
});
