/**
 * @file src/network/transport.ts
 * @description WebSocket transport binding for JGCNode.
 *
 * BITCOIN COMPARISON — net.cpp
 * ─────────────────────────────
 * Bitcoin's CConnman owns raw TCP sockets, a select/poll loop, and per-peer
 * send/receive buffers, feeding deserialized messages into PeerManager.
 *
 * JGC v0 uses WebSocket (the `ws` package) as the framed transport so we get
 * message boundaries, backpressure, and keep-alive for free, and binds each
 * socket to the JGCNode peer API:
 *
 *   socket lifecycle  → connectPeer() / disconnectPeer()
 *   incoming frames   → decodePeerMessage() → processMessage()
 *   PeerConnection.send → encodePeerMessage() → ws.send()
 *
 * ORDERING GUARANTEE: incoming messages are processed through a per-peer
 * promise pipeline. processMessage is async (block validation awaits), and
 * without serialization two BLOCK frames could validate concurrently — the
 * second would race the first's tip update and be rejected as out-of-order.
 * TCP gives us in-order delivery; the pipeline preserves it through async
 * processing (Bitcoin equivalent: one ProcessMessages pass per peer per loop).
 */

import { randomBytes } from "crypto";
import { WebSocket, WebSocketServer } from "ws";
import { lookupDiscoveredPeer } from "./discovery.js";
import type { JGCNode, PeerConnection } from "./node.js";
import { encodePeerMessage, decodePeerMessage } from "./wire.js";

/**
 * Upper bound on a single P2P frame. `ws` defaults to 100 MiB, which lets one
 * hostile peer hold ~100 MiB of buffer per connection before decode even runs.
 * 8 MiB comfortably fits any current JGC block (JSON-framed inference payloads
 * included) while bounding worst-case memory per peer. Frames over the limit
 * kill the connection (1009: message too big), which is the desired posture.
 */
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const outbound = { maxPayload: MAX_FRAME_BYTES, handshakeTimeout: 10_000, perMessageDeflate: false };
export const MAX_QUEUED_PEER_BYTES = 16 * 1024 * 1024;
export const MAX_QUEUED_PEER_MESSAGES = 128;
/**
 * Global cap on simultaneously attached inbound sockets. Per-peer frame and
 * queue bounds are not enough: an attacker opening thousands of idle sockets
 * from many source addresses could still allocate a WebSocket and a
 * serialized-processing pipeline per connection before peer admission runs.
 */
export const MAX_INBOUND_SOCKETS = 64;

/**
 * Bind an open WebSocket to a node as a peer.
 * Registers the peer (which triggers the VERSION handshake) and wires
 * frame decode → serialized processMessage dispatch.
 */
function attachSocket(
  node:    JGCNode,
  ws:      WebSocket,
  address: string,
  inbound: boolean,
): PeerConnection {
  const nowUnix = Math.floor(Date.now() / 1000);
  const peerId  = `${inbound ? "in" : "out"}:${address}#${randomBytes(4).toString("hex")}`;

  const conn: PeerConnection = {
    info: {
      peerId,
      address,
      version:       0,
      services:      0n,
      userAgent:     "",
      startHeight:   0,
      bestBlock:     "0".repeat(64),
      connectedAt:   nowUnix,
      lastSeen:      nowUnix,
      bytesSent:     0,
      bytesReceived: 0,
      inbound,
    },
    send: (msg) => new Promise<void>((resolve) => {
      const data = encodePeerMessage(msg, node.config.networkMagic);
      const finish = (error?: Error): void => {
        if (error) {
          console.warn("[Transport] Peer send failed");
          node.disconnectPeer(peerId);
          if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        } else {
          conn.info.bytesSent += data.length;
        }
        resolve();
      };

      if (ws.readyState !== WebSocket.OPEN) {
        finish(new Error(`socket is not open (readyState ${ws.readyState})`));
        return;
      }
      if (ws.bufferedAmount + data.length > MAX_QUEUED_PEER_BYTES) {
        finish(new Error("outbound peer queue exceeded"));
        return;
      }

      try {
        ws.send(data, error => finish(error ?? undefined));
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    }),
    disconnect: () => { closed = true; ws.terminate(); },
  };

  // Per-peer serialized processing pipeline (see file header).
  let pipeline: Promise<void> = Promise.resolve();
  let queuedBytes = 0;
  let queuedMessages = 0;
  let closed = false;
  ws.on("message", (data) => {
    if (closed) return;
    const frame = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data);
    conn.info.bytesReceived += frame.length;
    if (queuedBytes + frame.length > MAX_QUEUED_PEER_BYTES || queuedMessages >= MAX_QUEUED_PEER_MESSAGES) {
      closed = true;
      node.disconnectPeer(peerId);
      ws.terminate();
      return;
    }
    queuedBytes += frame.length;
    queuedMessages++;
    pipeline = pipeline
      .then(async () => {
        if (closed) return;
        const msg = decodePeerMessage(frame, node.config.networkMagic);
        if (msg === null) {
          console.warn("[Transport] Dropping malformed message");
          node.reportPeerViolation(peerId, "malformed-frame");
          return;
        }
        await node.processMessage(peerId, msg);
      })
      .catch(() => {
        closed = true;
        node.disconnectPeer(peerId);
        ws.terminate();
        console.error("[Transport] Could not process peer message");
      })
      .finally(() => { queuedBytes -= frame.length; queuedMessages--; });
  });

  ws.on("close", () => { closed = true; node.disconnectPeer(peerId); });
  ws.on("error", () => console.error("[Transport] Peer socket error"));

  node.connectPeer(conn);
  return conn;
}

export interface P2PServer {
  port: number;
  close(): Promise<void>;
}

/**
 * Start listening for inbound peer connections.
 *
 * @param node Node to bind inbound peers to.
 * @param port TCP port to listen on.
 * @param host Bind address — defaults to loopback; pass "0.0.0.0" to expose
 *             publicly (NOT recommended until binary framing + checksums land).
 */
export function startP2PServer(
  node: JGCNode,
  port: number,
  host: string = "127.0.0.1",
  opts: { maxInboundSockets?: number } = {},
): Promise<P2PServer> {
  const maxInboundSockets = opts.maxInboundSockets ?? MAX_INBOUND_SOCKETS;
  if (!Number.isSafeInteger(maxInboundSockets) || maxInboundSockets < 1 || maxInboundSockets > 4096) {
    return Promise.reject(new Error("maxInboundSockets must be an integer from 1 to 4096"));
  }
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port, host, maxPayload: MAX_FRAME_BYTES });

    wss.on("connection", (ws, req) => {
      // `clients` already contains this socket. Terminate before allocating a
      // peer object or message pipeline when the global bound is reached.
      if (wss.clients.size > maxInboundSockets) {
        ws.terminate();
        return;
      }
      const address = `${req.socket.remoteAddress}:${req.socket.remotePort}`;
      attachSocket(node, ws, address, true);
    });

    wss.on("listening", () => {
      const address = wss.address();
      resolve({
        port: typeof address === "string" || address === null ? port : address.port,
        close: () => new Promise<void>((done) => {
          for (const client of wss.clients) client.terminate();
          wss.close(() => done());
        }),
      });
    });

    wss.on("error", reject);
  });
}

/**
 * Open an outbound connection to a peer.
 * Resolves once the socket is open and the peer is registered with the node
 * (the VERSION handshake is already in flight at that point).
 */
export function dialPeer(node: JGCNode, url: string): Promise<PeerConnection> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, outbound);
    ws.on("open",  () => resolve(attachSocket(node, ws, url, false)));
    ws.on("error", reject);
  });
}

/** A managed set of outbound peer connections with auto-reconnect. */
export interface PeerLinks {
  /** Stop all links and cancel pending reconnects. */
  close(): void;
}

/**
 * Maintain outbound connections to a set of peer URLs, reconnecting with a
 * fixed backoff whenever a link drops. This is the bootstrap/seed-list path —
 * the multi-peer analog of dialPeer (Bitcoin: -addnode / -connect + the
 * connection manager that keeps outbound slots full).
 *
 * On (re)connection the VERSION handshake fires automatically; if the peer is
 * ahead, the node requests headers and catches up — so a reconnecting node
 * re-syncs any blocks it missed while disconnected.
 */
export function connectToPeers(
  node: JGCNode,
  urls: string[],
  opts: { retryMs?: number } = {},
): PeerLinks {
  const retryMs = opts.retryMs ?? 2000;
  let stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sockets = new Set<WebSocket>();

  const dial = (url: string): void => {
    if (stopped) return;
    const ws = new WebSocket(url, outbound);
    sockets.add(ws);
    ws.on("open",  () => { if (stopped) ws.terminate(); else attachSocket(node, ws, url, false); });
    ws.on("error", () => { /* a "close" follows; reconnect is handled there */ });
    ws.on("close", () => {
      sockets.delete(ws);
      if (stopped) return;
      const t = setTimeout(() => { timers.delete(t); dial(url); }, retryMs);
      timers.add(t);
    });
  };

  for (const url of urls) dial(url);

  return {
    close(): void {
      stopped = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const ws of sockets) ws.terminate();
      sockets.clear();
    },
  };
}

/**
 * Discovery-aware connection manager: dial the seed URLs, then keep outbound
 * slots full by dialing peers the node has *learned about* via ADDR gossip
 * (node.getDialCandidates()), up to `maxOutbound`. Seeds reconnect on drop;
 * discovered peers are re-evaluated each fill tick and whenever a new address
 * arrives. This is the no-central-seed path: a node that knows one peer reaches
 * the rest of the network as addresses propagate.
 *
 * BITCOIN ANALOG: CConnman's outbound connection slots fed by addrman.
 */
export function maintainPeers(
  node: JGCNode,
  seeds: string[],
  opts: { retryMs?: number; maxOutbound?: number; fillIntervalMs?: number } = {},
): PeerLinks {
  const retryMs        = opts.retryMs ?? 2000;
  const fillIntervalMs = opts.fillIntervalMs ?? 2000;
  const maxOutbound    = opts.maxOutbound ?? node.maxPeerLimit;
  let stopped = false;
  const timers  = new Set<ReturnType<typeof setTimeout>>();
  const sockets = new Set<WebSocket>();
  const dialing = new Set<string>(); // URLs this manager has in flight / connected

  const dial = (url: string, isSeed: boolean): void => {
    if (stopped || dialing.has(url)) return;
    dialing.add(url);
    const options = isSeed ? outbound : { ...outbound, lookup: lookupDiscoveredPeer };
    const ws = new WebSocket(url, options);
    sockets.add(ws);
    ws.on("open",  () => { if (stopped) ws.terminate(); else attachSocket(node, ws, url, false); });
    ws.on("error", () => { /* "close" follows */ });
    ws.on("close", () => {
      sockets.delete(ws);
      dialing.delete(url);
      if (stopped) return;
      // Seeds are kept warm; discovered peers are re-dialed by the fill loop.
      if (isSeed) { const t = setTimeout(() => { timers.delete(t); dial(url, true); }, retryMs); timers.add(t); }
    });
  };

  const fillOnce = (): void => {
    if (stopped || node.peerCount() >= maxOutbound) return;
    for (const url of node.getDialCandidates()) {
      if (sockets.size >= maxOutbound || node.peerCount() >= maxOutbound) break;
      if (!dialing.has(url)) dial(url, false);
    }
  };
  const tick = (): void => { if (stopped) return; fillOnce(); const t = setTimeout(tick, fillIntervalMs); timers.add(t); };

  for (const url of seeds) dial(url, true);
  const t0 = setTimeout(tick, fillIntervalMs); timers.add(t0);
  const onAddr = (): void => fillOnce();   // dial promptly when new addresses arrive
  node.on("addr", onAddr);

  return {
    close(): void {
      stopped = true;
      node.off("addr", onAddr);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const ws of sockets) ws.terminate();
      sockets.clear();
    },
  };
}
