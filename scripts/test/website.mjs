// Exercise the production response, including Next's proxy and generated script tags.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";

const gates = JSON.parse(readFileSync("docs/mainnet/gate-status.json", "utf8"));
const work = JSON.parse(readFileSync("docs/evidence/guide-work/guide-results.json", "utf8"));
const log = readFileSync("docs/evidence/solo-soak.json");
assert.equal(createHash("sha256").update(log).digest("hex"), "5adbad172446e5266b1cc4676480ab948056a3423444f71bb3ee2e927a715bf3");
const soak = JSON.parse(log);
assert.equal(soak.headerClock, "synthetic");
assert.equal(soak.hosts, 1);
assert.equal(soak.partition.isolatedPeerCount, 0);
assert.equal(soak.partition.isolatedNodeHeight, 50000);
assert.equal(soak.partition.isolatedTipHash, soak.partition.splitHash);
assert.equal(soak.finalTips.length, 5);
assert.ok(soak.finalTips.every(t => t.tipHeight === 100000 && t.tipHash === soak.finalTips[0].tipHash));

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
  async function page(path, status = 200) {
    assert.equal(server.exitCode, null);
    const response = await fetch(base + path, { redirect: "error" });
    assert.equal(response.status, status, path);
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
    assert.doesNotMatch(html, /<(?:iframe|form)\b|localhost:7777|127\.0\.0\.1:7777|seed-a\.junctiongenerator|cloudflareinsights/i);
    for (const [tag] of html.matchAll(/<script\b[^>]*>/g)) assert.ok(tag.includes(`nonce="${nonce}"`), path);
    if (status === 200) {
      const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
      assert.ok(title && html.includes('property="og:title" content="' + title + '"'), path + " preview title");
    }
    return html;
  }
  const home = await page("/");
  await page("/");
  assert.match(home, /node scripts\/search\.mjs backup/);
  assert.match(home, /Decentralized AI computing infrastructure/);
  assert.match(home, /Distributed AI inference remains a research goal/);
  assert.ok(home.includes(work.scores + " scores matched"));
  for (const batch of work.receipts) assert.ok(home.includes(batch.shard + "</strong>" + batch.documents + " guides"));
  assert.match(home, /Cloudflare for security/);
  assert.match(home, /type="file"/);
  assert.match(home, /type="search"/);
  assert.match(home, /STORAGE-RECOVERY\.md#L33-L35/);
  assert.doesNotMatch(home, /mining|faucet|airdrop|wallet|web3/i);
  const review = await page("/review");
  for (const page of [home, review]) assert.ok(page.includes("/runs/" + work.run + "/attempts/" + work.attempt));
  assert.match(review, /guide-results\.json/);
  assert.match(review, /Mainnet remains blocked/);
  const text = review.replaceAll("<!-- -->", "");
  assert.equal(gates.ready, false);
  assert.ok(text.includes(gates.baselineMissingGates.length + " open engineering checks"));
  const signed = gates.gates.filter(gate => gate.evidenceSatisfied).length;
  assert.ok(text.includes(signed + " of " + gates.gates.length + " gates have verified, signed evidence"));
  const history = await page("/testnet");
  for (const fact of ["6,049", "synthetic timestamps", "50,000", "100,000", "one computer", "/evidence/solo-soak.json"]) {
    assert.ok(history.includes(fact), fact);
  }
  assert.match(history, /deployer wallet is compromised/);
  const map = await (await fetch(base + "/sitemap.xml")).text();
  const paths = [...map.matchAll(/<loc>https:\/\/junctiongenerator\.net(\/[^<]*)<\/loc>/g)].map(m => m[1]);
  for (const path of ["/", "/blog", "/review", "/community", "/downloads", "/testnet", "/whitepaper"]) {
    assert.ok(paths.includes(path), path);
  }
  for (const path of paths) await page(path);
  await page("/does-not-exist", 404);
  for (const [path, type] of [["/icon.svg", "image/svg+xml"], ["/feed.xml", "application/rss+xml"], ["/opengraph-image", "image/png"]]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get("content-type").startsWith(type), path);
  }
  const retired = await fetch(base + "/jgt-faucet", { redirect: "manual" });
  assert.equal(retired.status, 308);
  assert.equal(new URL(retired.headers.get("location"), base).href, base + "/");
  if (process.argv.includes("--browser")) {
    const { checkBrowser } = await import("./browser.mjs");
    await checkBrowser(base);
  }
  console.log("Verified privacy headers, script nonces, citations, archive warnings and " + paths.length + " sitemap pages.");
} finally {
  server.kill();
}
