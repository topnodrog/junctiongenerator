import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import WebSocket from "ws";
import { validatePeerUrl } from "../config/testnet-options.js";

const { values } = parseArgs({ options: {
  seed: { type: "string", multiple: true },
  "timeout-ms": { type: "string", default: "15000" },
  append: { type: "string" },
} });
const urls = values.seed ?? [];
if (!urls.length || urls.length > 32) throw new Error("Provide 1 to 32 operator addresses with --seed");
const timeoutMs = Number(values["timeout-ms"]);
if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
  throw new Error("--timeout-ms must be an integer from 1000 to 60000");
}
const peers = urls.map(raw => {
  const url = new URL(validatePeerUrl(raw, "--seed"));
  if (url.protocol !== "wss:") throw new Error("Public seed checks require WSS");
  return url.href;
});
if (new Set(peers).size !== peers.length) throw new Error("Duplicate seed address");

function reachable(url: string): Promise<boolean> {
  return new Promise(done => {
    const ws = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 1024, perMessageDeflate: false });
    ws.once("error", () => done(false));
    ws.once("open", () => { done(true); ws.terminate(); });
  });
}

// A successful handshake says nothing about chain identity or synchronization.
// Keep endpoints, timing details and network errors out of shared evidence.
const results = await Promise.all(peers.map(reachable));
const record = JSON.stringify({
  kind: "public-wss-transport/v2", capturedAt: new Date().toISOString(),
  attempted: peers.length, reachable: results.filter(Boolean).length,
});
console.log(record);
if (values.append) {
  const path = resolve(values.append);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, record + "\n", { mode: 0o600 });
}
if (!results.every(Boolean)) process.exitCode = 1;
