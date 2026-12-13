/** Read-only chain totals for observers. Private operator data stays off browser routes. */

import { createHash, timingSafeEqual } from "crypto";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "http";
import type { AddressBalance } from "./public-testnet-api.js";
import { explorerSummary, type ExplorerSummary } from "./explorer-summary.js";

/**
 * The snapshot served at GET /status. All money fields are pre-formatted decimal
 * JGC strings (the node speaks BigInt base units internally; the browser must not
 * have to). `null` means "not known to this process", never a faked zero.
 */
export interface NodeStatus {
  running: true;
  version: string;
  /** "regtest" | "testnet" | "mainnet" — the chain this node is on. */
  network: string;
  /** epoch ms when the status server started. */
  startedAt: number;
  uptimeSec: number;
  /** chain tip height, or null when no chain store is loaded. */
  height: number | null;
  /** Connected P2P peers, or null when this status process has no live node. */
  peerCount: number | null;
  /** whether real chain state backs the balance figures below. */
  chain: boolean;
  /** the watched/owned address, or null if none configured. */
  address: string | null;
  /** keystore label, when the address came from an unlocked key. */
  label: string | null;
  /** mature, spendable balance — "current JGC". */
  balanceJGC: string;
  /** immature coinbase awaiting maturity — "pending JGC". */
  pendingJGC: string;
  /** configured junctioning model (informational), or null. */
  model: string | null;
  /** Active process role; this distinguishes a participant from a back-checker. */
  role: "back-checker" | "participant" | "designated-producer" | "status-observer";
  /** Whether this process is currently submitting pilot participation receipts. */
  participating: boolean;
  /** Present when this process can act as the designated testnet producer. */
  producer?: {
    enabled: boolean;
    producedBlocks: number;
    lastProducedHeight: number | null;
    lastError: string | null;
    waitingForTFLOPS: number;
  };
}

/** Produces a fresh snapshot per request so balances track the live chain. */
export type StatusProvider = () => NodeStatus | Promise<NodeStatus>;

export interface StatusServerOptions {
  /** TCP port. Default $JGC_STATUS_PORT or 7777. */
  port?: number;
  /** Bind address. Default 127.0.0.1 (loopback). */
  host?: string;
  /** Optional, deliberately narrow public testnet API. `/status` stays private. */
  publicApi?: {
    explorer(): ExplorerSummary | Promise<ExplorerSummary>;
  };
  /** Optional wallet query available only through the private loopback listener. */
  localBalance?(address: string): AddressBalance | Promise<AddressBalance>;
  /** Browser allowlist for health and aggregate data only. Off by default. */
  allowedOrigins?: readonly string[];
  /** Bearer token required for private /status routes. Never sent by browsers. */
  statusToken?: string;
  /** Expose private routes on a public bind; requires statusToken. */
  allowPrivateStatusOnPublicBind?: boolean;
  /** Serve only the narrow public read-only routes, even on loopback. */
  publicApiOnly?: boolean;
}

export interface StatusServerHandle {
  readonly port: number;
  readonly host: string;
  close(): Promise<void>;
}

const DEFAULT_PORT = 7777;
const DEFAULT_HOST = "127.0.0.1";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost", "[::1]", "0:0:0:0:0:0:0:1"]);
const MAX_REQUEST_URL_BYTES = 2048;

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

export function allowedStatusOrigins(host: string, override?: readonly string[]): string[] {
  if (isLoopbackHost(host)) return [];
  const origins = override ?? process.env.JGC_STATUS_ALLOWED_ORIGINS?.split(",") ?? [];
  return [...new Set(origins.map(origin => origin.trim()).filter(origin => {
    try {
      const url = new URL(origin);
      return url.protocol === "https:" && url.origin === origin;
    } catch { return false; }
  }))];
}

function setSecurityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(payload);
}

function bearerMatches(req: IncomingMessage, expected: string): boolean {
  const header = req.headers.authorization ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const digest = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(provided), digest(expected)) && provided.length > 0;
}

export function startStatusServer(
  provider: StatusProvider,
  opts: StatusServerOptions = {},
): Promise<StatusServerHandle> {
  const port = opts.port ?? (Number(process.env.JGC_STATUS_PORT) || DEFAULT_PORT);
  const host = opts.host ?? DEFAULT_HOST;
  const loopback = isLoopbackHost(host);
  const privateRoutesAllowed = !opts.publicApiOnly
    && (loopback || opts.allowPrivateStatusOnPublicBind === true);
  if (!loopback && privateRoutesAllowed && !opts.statusToken) {
    return Promise.reject(new Error("exposing /status on a public bind requires statusToken"));
  }
  const allowedOrigins = allowedStatusOrigins(host, opts.allowedOrigins);
  const server: Server = createServer(async (req, res) => {
    setSecurityHeaders(res);
    const target = req.url ?? "/";
    if (target.length > MAX_REQUEST_URL_BYTES) return sendJson(res, 414, { error: "request too long" });
    const [path, query] = target.split("?", 2);
    const publicRoute = path === "/healthz" || path === "/explorer";
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!publicRoute || !allowedOrigins.includes(origin)) return sendJson(res, 403, { error: "origin not allowed" });
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    if (req.method !== "GET") return sendJson(res, 405, { error: "method not allowed" });
    const absent = () => sendJson(res, 404, { error: "not found" });
    try {
      if (path === "/healthz") return sendJson(res, 200, { ok: true });
      if (path === "/explorer" && opts.publicApi) {
        return sendJson(res, 200, explorerSummary(await opts.publicApi.explorer()));
      }
      const balance = path === "/balance" && loopback && opts.localBalance;
      if (!privateRoutesAllowed || (!balance && path !== "/status" && path !== "/")) return absent();
      // A browser must never read private data by pointing a different hostname at loopback.
      if (loopback && !isLoopbackHost((req.headers.host ?? "").replace(/:\d+$/, ""))) return absent();
      if (opts.statusToken && !bearerMatches(req, opts.statusToken)) return sendJson(res, 401, { error: "unauthorized" });
      if (balance) {
        const address = new URLSearchParams(query).get("address") ?? "";
        if (!/^1QGC[0-9a-f]{40}$/.test(address)) return sendJson(res, 400, { error: "invalid address" });
        return sendJson(res, 200, await balance(address));
      }
      sendJson(res, 200, await provider());
    } catch {
      sendJson(res, 503, { error: "data unavailable" });
    }
  });

  return new Promise<StatusServerHandle>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.removeListener("error", reject);
      const address = server.address();
      resolve({
        port: typeof address === "string" || address === null ? port : address.port,
        host,
        close: () =>
          new Promise<void>((res, rej) =>
            server.close((err) => (err ? rej(err) : res())),
          ),
      });
    });
  });
}
