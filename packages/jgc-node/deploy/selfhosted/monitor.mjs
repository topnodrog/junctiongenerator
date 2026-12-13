#!/usr/bin/env node
// Dependency-free reachability check. Only the operator knows which host
// corresponds to each result. No URLs, response bodies or raw errors in output.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const network = "jgtc-testnet-v2";
const genesis = "da5c0c28e076211e13e75f8cd28fe98f81080dafefc5ad803620961d16ee1d77";

export function seedHttpsOrigin(seedUrl) {
  if (typeof seedUrl !== "string" || !/^wss:\/\//i.test(seedUrl)) throw new Error("expected wss:// seed");
  const url = new URL(seedUrl);
  if (url.username || url.password || url.search || url.hash) throw new Error("credentials or query rejected");
  url.protocol = "https:";
  return url.origin;
}

async function read(fetcher, url) {
  const res = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw Error();
  }
  const chunks = [];
  let size = 0;
  for await (const bytes of res.body) {
    size += bytes.byteLength;
    if (size > 64 * 1024) throw Error();
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function checkSeeds(seedUrls, fetcher = fetch) {
  if (!Array.isArray(seedUrls) || !seedUrls.length || seedUrls.length > 32) throw new Error("expected 1..32 seed URLs");
  const checkedAt = new Date().toISOString();
  const results = [];
  const hosts = new Set();
  for (const seed of seedUrls) {
    let error = "invalid-seed";
    try {
      const origin = seedHttpsOrigin(seed);
      const host = new URL(origin).hostname.replace(/\.+$/, "");
      if (!host) throw Error();
      error = "duplicate-host";
      if (hosts.has(host)) throw Error();
      hosts.add(host);
      error = "healthz";
      if ((await read(fetcher, origin + "/healthz")).ok !== true) throw Error();
      error = "explorer";
      const row = await read(fetcher, origin + "/explorer");
      const { height, peerCount, health } = row;
      if (row.network !== network || row.genesisHash !== genesis || row.proofMode !== "simnet-receipts-v1"
          || row.issuance?.supplyConserved !== true || ![height, peerCount].every(n => Number.isSafeInteger(n) && n >= 0)
          || (health !== "healthy" && health !== "waiting")) throw Error();
      results.push({ ok: true, height, peerCount, health });
    } catch {
      results.push({ ok: false, error });
    }
  }
  return { checkedAt, network, healthy: results.filter(r => r.ok).length, total: results.length, results };
}

export function inventorySeeds(path) {
  const inventory = JSON.parse(readFileSync(path, "utf8"));
  if (inventory.schemaVersion !== 1 || inventory.network !== network) throw new Error("invalid inventory");
  return inventory.operators.map(operator => operator?.seedUrl);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [flag, value, extra] = process.argv.slice(2);
    if (extra !== undefined || (flag && (!value || !["--inventory", "--seeds"].includes(flag)))) throw Error();
    const seeds = flag === "--seeds" ? value.split(",").map(s => s.trim())
      : inventorySeeds(value ?? new URL("./inventory.json", import.meta.url));
    const report = await checkSeeds(seeds);
    console.log(JSON.stringify(report, null, 2));
    if (report.healthy !== report.total) process.exitCode = 1;
  } catch {
    console.error("Provide a valid testnet inventory or --seeds with 1..32 WSS seeds.");
    process.exitCode = 2;
  }
}
