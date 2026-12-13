// Coordinated JGTC test. Keep the seed out of process arguments and logs.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { validatePeerUrl } from "../dist/config/testnet-options.js";
import { evaluateExplorerEvidence, parseExplorerEvidence } from "../dist/ops/soak-evidence.js";

const read = async url => {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw Error();
  return res.json();
};

export async function checkObserver(seed, height, hash, signal) {
  if (!seed?.startsWith("wss://") || seed.includes(",") || !Number.isSafeInteger(height) || height < 1
      || !/^(?!0{64})[0-9a-f]{64}$/.test(hash)) throw Error();
  validatePeerUrl(seed, "test seed");
  const dir = mkdtempSync(join(tmpdir(), "jgtc-observer-"));
  const { PATH, SystemRoot, NODE_EXTRA_CA_CERTS } = process.env;
  async function phase(label, online, seconds, prior) {
    const observer = spawn(process.execPath, ["dist/scripts/testnet-node.js", "--seed-only", "--port", "0",
      "--status-port", "0", "--datadir", dir], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH, SystemRoot, NODE_EXTRA_CA_CERTS, HOME: dir, JGC_SEEDS: online ? seed : "" } });
    const closed = once(observer, "close");
    const stop = setTimeout(() => observer.kill("SIGKILL"), seconds * 1000 + 5000);
    let statusUrl, rejected = false;
    createInterface({ input: observer.stdout }).on("line", line => {
      statusUrl ??= /^\[testnet\] status:\s+(http:\/\/127\.0\.0\.1:\d+\/status)$/.exec(line)?.[1];
    });
    createInterface({ input: observer.stderr }).on("line", line => {
      if (line.includes("Peer guard rejected")) rejected = true;
    });
    try {
      const until = Date.now() + seconds * 1000;
      while (Date.now() < until && observer.exitCode === null && !rejected && !signal?.aborted) {
        await delay(300);
        if (!statusUrl) continue;
        const status = await read(statusUrl);
        if (status.role !== "back-checker" || status.participating !== false ||
            status.producer?.enabled !== false || status.address !== null) throw Error();
        if (status.height < (prior?.height ?? height) || status.peerCount !== Number(online)) continue;
        const snapshot = parseExplorerEvidence(await read(statusUrl.replace(/status$/, "explorer")));
        if (!snapshot.recentBlocks.some(b => b.height === height && b.hash === hash)) throw Error("checkpoint mismatch");
        if (evaluateExplorerEvidence(snapshot).status === "fail" || rejected ||
            (prior && !snapshot.recentBlocks.some(b => b.height === prior.height && b.hash === prior.tipHash)) ||
            (!online && snapshot.height !== prior.height)) throw Error();
        console.log(label + " confirmed checkpoint " + height + " " + hash);
        return snapshot;
      }
      throw Error();
    } finally {
      observer.kill();
      await closed.finally(() => clearTimeout(stop));
    }
  }
  try {
    const synced = await phase("Fresh sync", true, 2100);
    await phase("Offline restart", false, 180, synced);
    await phase("Reconnect", true, 180, synced);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { JGTC_TEST_SEED, JGTC_TEST_HEIGHT, JGTC_TEST_HASH } = process.env;
  try {
    if (!/^[1-9][0-9]*$/.test(JGTC_TEST_HEIGHT)) throw Error();
    await checkObserver(JGTC_TEST_SEED, Number(JGTC_TEST_HEIGHT), JGTC_TEST_HASH);
  } catch {
    console.error("Observer check failed. Verify the approved WSS seed and recent checkpoint.");
    process.exitCode = 1;
  }
}
