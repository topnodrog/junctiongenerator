// Exercise the production response, including Next's proxy and generated script tags.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const work = read("docs/evidence/guide-work/guide-results.json");
const build = read("docs/evidence/runner-build.json");
const gates = read("docs/mainnet/gate-status.json");
const listener = createServer();
await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
const port = String(listener.address().port);
await new Promise(resolve => listener.close(resolve));
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port],
  { windowsHide: true, stdio: "inherit" });

try {
  const base = "http://127.0.0.1:" + port;
  const seen = new Set();
  for (let i = 0; i < 60 && server.exitCode === null; i++) {
    if (await fetch(base, { method: "HEAD" }).catch(() => null)) break;
    await pause(250);
  }
  async function page(path) {
    assert.equal(server.exitCode, null);
    const response = await fetch(base + path, { redirect: "error" });
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("set-cookie"), null);
    const policy = response.headers.get("content-security-policy");
    const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
    assert.ok(nonce && !seen.has(nonce));
    seen.add(nonce);
    assert.doesNotMatch(policy, /unsafe-|https?:|wss?:/);
    for (const rule of ["connect-src 'self'", "form-action 'none'", "frame-ancestors 'none'"]) {
      assert.ok(policy.split("; ").includes(rule), rule);
    }
    const html = await response.text();
    assert.doesNotMatch(html, /<(?:iframe|form|input)\b|localhost:7777|127\.0\.0\.1:7777|seed-a\.junctiongenerator|cloudflareinsights/i);
    for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) assert.ok(tag.includes(`nonce="${nonce}"`), path);
    return html;
  }
  const home = await page("/");
  await page("/");
  for (const guide of Object.values(work.guides)) assert.ok(home.includes("/blob/" + work.commit + "/" + guide));
  assert.ok(home.includes("/runs/" + work.run + "/attempts/" + work.attempt));
  assert.ok((await page("/testnet")).includes(work.isolatedTestnet.hash));
  const review = await page("/review");
  assert.equal(review.match(/<details\b/g)?.length, gates.gates.length);
  for (const gate of gates.gates) {
    for (const file of gate.requiredArtifacts) assert.ok(review.includes(`<code>${file}</code>`), file);
  }
  for (const digest of Object.values(build.sha256)) assert.ok(review.includes(digest));
  assert.ok(review.includes("/runs/" + build.run + "/attempts/" + build.attempt));
  assert.ok(review.includes("/commit/" + build.revision));
  assert.match(home, /Mainnet blocked/);
  assert.equal(gates.ready, false);
  await page("/community");
  await page("/downloads");
  console.log("Website headers, recorded evidence, guide links and gate count verified.");
} finally {
  server.kill();
}
