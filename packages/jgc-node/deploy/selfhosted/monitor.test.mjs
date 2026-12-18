import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkSeeds, seedHttpsOrigin } from "./monitor.mjs";

const response = (body, status = 200) => Response.json(body, { status });

const healthyExplorer = {
  network: "jgtc-testnet-v2", height: 42, peerCount: 2,
  genesisHash: "da5c0c28e076211e13e75f8cd28fe98f81080dafefc5ad803620961d16ee1d77",
  proofMode: "simnet-receipts-v1",
  health: "healthy", issuance: { supplyConserved: true },
};

test("derives an https origin only from a clean wss seed", () => {
  assert.equal(seedHttpsOrigin("wss://seed.example.test"), "https://seed.example.test");
  assert.throws(() => seedHttpsOrigin("ws://seed.example.test"), /wss/);
  assert.throws(() => seedHttpsOrigin("wss://user:pass@seed.example.test"), /credentials/);
  assert.throws(() => seedHttpsOrigin("wss://seed.example.test/?token=1"), /query/);
});

test("accepts healthy, supply-conserving seeds", async () => {
  const report = await checkSeeds(["wss://seed-a.example.test", "wss://seed-b.example.test"], async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(options.signal);
    if (url.endsWith("/healthz")) return response({ ok: true });
    return response(url.includes("seed-a") ? healthyExplorer : { ...healthyExplorer, health: "waiting" });
  });
  assert.equal(report.healthy, 2);
  assert.equal(report.total, 2);
  assert.equal(report.results[0].height, 42);
  assert.equal(report.results[1].health, "waiting");
  assert.doesNotMatch(JSON.stringify(report), /example\.test/);
});

test("fails closed on wrong network, broken supply, unhealthy status and errors", async () => {
  const cases = [
    response({ ...healthyExplorer, network: "other-chain" }),
    response({ ...healthyExplorer, genesisHash: "0".repeat(64) }),
    response({ ...healthyExplorer, health: "degraded" }),
    response({ ...healthyExplorer, health: "private" }),
    response({ ...healthyExplorer, peerCount: { name: "private" } }),
    response({ ...healthyExplorer, extra: "x".repeat(65536) }),
    new Response("private body"),
    response({ ...healthyExplorer, issuance: { supplyConserved: false } }),
    response({ error: "down" }, 503),
  ];
  for (const explorer of cases) {
    const report = await checkSeeds(["wss://seed.example.test"], async (url) =>
      url.endsWith("/healthz") ? response({ ok: true }) : explorer);
    assert.equal(report.healthy, 0);
    assert.ok(report.results[0].error);
    assert.doesNotMatch(JSON.stringify(report), /private|example\.test/);
  }
  const failing = await checkSeeds(["wss://seed.example.test"], async () => { throw new Error("private detail"); });
  assert.equal(failing.healthy, 0);
  assert.ok(failing.results[0].error);
  assert.doesNotMatch(JSON.stringify(failing), /private|example\.test/);
});

test("counts invalid entries as failures and checks a hostname only once", async () => {
  let requests = 0;
  const report = await checkSeeds(["wss://seed.example.test", "wss://SEED.example.test.:443/p2p",
    "wss://private:secret@seed.example.test", "", undefined], async url => {
    requests++;
    return response(url.endsWith("/healthz") ? { ok: true } : healthyExplorer);
  });
  assert.equal(requests, 2);
  assert.equal(report.healthy, 1);
  assert.equal(report.total, 5);
  assert.equal(report.results[1].error, "duplicate-host");
  assert.doesNotMatch(JSON.stringify(report), /example\.test|private|secret/);
});

test("CLI never prints bad input, private paths or stack traces", () => {
  for (const [flag, value, code] of [["--inventory", "private-missing.json", 2], ["--seeds", "private-invalid,", 1]]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./monitor.mjs", import.meta.url)), flag, value],
      { encoding: "utf8", windowsHide: true });
    assert.equal(result.status, code);
    assert.doesNotMatch(result.stdout + result.stderr, /private|monitor\.mjs|file:\/\//);
  }
});

test("rejects empty or oversized seed lists", async () => {
  await assert.rejects(() => checkSeeds([], async () => response({ ok: true })), /1\.\.32/);
  await assert.rejects(() => checkSeeds(Array.from({ length: 33 }, (_, i) => `wss://s${i}.example.test`),
    async () => response({ ok: true })), /1\.\.32/);
});
