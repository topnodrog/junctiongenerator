// Offline replay uses public Git objects only. --hosted also checks GitHub's job history.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sha256Canonical as digest } from "../dist/config/mainnet-launch-control.js";
import { combine } from "./guide-work.mjs";

const read = name => JSON.parse(readFileSync(new URL("../../../docs/evidence/guide-work/" + name + ".json", import.meta.url), "utf8"));
const report = read("guide-results");
const scores = ["Linux", "Windows"].map(read);
// Pin exactly the report named in the restart job and the two inspected public receipts.
assert.equal(digest(report), "7e0e4e190c17b2058e90a76a6e474c01e1e3bdc5505290f8b5661ebe73056143");
assert.equal(digest(scores), "427c9ff048ee0e17b1a89aa42ba7fd1d18fbbb85f346c9959aa5c9373aea499a");
assert.deepEqual(await combine(report, scores, undefined, report.isolatedTestnet.timestamp), report);
console.log("Replayed", report.scores, "scores and two signed receipts. Isolated block", report.isolatedTestnet.hash);

if (process.argv.includes("--hosted")) {
  const repo = "topnodrog/junctiongenerator";
  const url = "https://api.github.com/repos/" + repo + "/actions/runs/" + report.run + "/attempts/" + report.attempt;
  async function get(path) {
    const response = await fetch(url + path, { redirect: "error", signal: AbortSignal.timeout(15000) });
    assert.ok(response.ok, "Could not confirm job history. HTTP " + response.status);
    return response.json();
  }
  const [run, { jobs, total_count }] = await Promise.all([get(""), get("/jobs")]);
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.head_repository.full_name, repo);
  assert.equal(run.path, ".github/workflows/guide-work.yml");
  assert.equal(run.event, "push");
  assert.equal(String(run.id), report.run);
  const expected = new Map([
    ["Score / ubuntu-latest", "ubuntu-latest"],
    ["Score / windows-latest", "windows-latest"],
    ["Replay scores and check isolated JGTC block", "ubuntu-latest"],
    ["Guide result / " + digest(report), "windows-latest"],
  ]);
  assert.equal(total_count, expected.size);
  for (const item of [run, ...jobs]) {
    assert.equal(item.head_sha, report.commit);
    assert.equal(String(item.run_attempt), report.attempt);
    assert.equal(item.status, "completed");
    assert.equal(item.conclusion, "success");
  }
  for (const job of jobs) {
    assert.deepEqual(job.labels, [expected.get(job.name)]);
    assert.ok(expected.delete(job.name));
  }
  assert.equal(expected.size, 0);
  console.log("GitHub confirmed the two scoring jobs, replay and restart at", run.html_url);
}
