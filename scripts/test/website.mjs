// Exercise the production response, including Next's proxy and generated script tags.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";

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
  assert.match(home, /174 scores matched/);
  for (const [system, count] of [["Windows", 10], ["macOS", 10], ["Linux", 9]]) {
    assert.ok(home.includes(`<strong>${system}</strong>${count} guides`), system);
  }
  assert.ok(home.includes('href="/review#results"'));
  assert.match(home, /Your files and searches stay in your browser\. Cloudflare may set a security cookie\./);
  assert.match(home, /type="file"/);
  assert.match(home, /type="search"/);
  assert.match(home, /STORAGE-RECOVERY\.md#L33-L35/);
  assert.doesNotMatch(home, /mining|faucet|airdrop|wallet|web3/i);
  const review = await page("/review");
  const record = readFileSync("docs/evidence/guide-pilot/README.md", "utf8");
  const matches = [...record.matchAll(/^\| ([^|]+) \| \[([^\]]+)\]\((https:\/\/github\.com\/[^)]+)\) \|$/gm)];
  assert.equal(matches.length, 6);
  assert.ok(review.includes('id="results"'));
  for (const [, topic, title, url] of matches) {
    assert.ok(review.includes(`<td>${topic}</td><td><a href="${url}">${title}`), topic);
  }
  for (const html of [home, review]) {
    assert.match(html, /52135083230\/attempts\/2/);
    assert.match(html, /guide-pilot\/README\.md#check-the-work/);
    assert.doesNotMatch(html, /wss?:\/\/|publicKey|taskCommitment|49243071258/);
  }
  assert.match(review, /52227299726\/attempts\/1/);
  assert.match(review, /guide-pilot\/guide-replay\.json/);
  assert.match(review, /Mainnet remains blocked/);
  const history = await page("/testnet");
  assert.match(history, /deployer wallet is compromised/);
  assert.match(history, /Join the Windows soak/);
  const downloads = await page("/downloads");
  assert.ok(downloads.includes('href="https://github.com/topnodrog/junctiongenerator/blob/main/docs/WINDOWS_SOAK.md"'));
  assert.ok(downloads.includes('href="/community#hire"'));
  assert.match(downloads, /archived November package/);
  assert.doesNotMatch(downloads, /wss:\/\/|releases\/download\//);
  const community = await page("/community");
  assert.ok(community.includes('id="hire"') && community.includes("Contact James by email"));
  assert.doesNotMatch(community, /mailto:|cdn-cgi\/l\/email-protection|email-decode\.min\.js/i);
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
