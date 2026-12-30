import { randomInt } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { TESTNET_NETWORK as network, TESTNET_GENESIS_HASH, createNetworkGenesis } from "../../dist/config/networks.js";
import { hashBlockHeader } from "../../dist/consensus/block.js";
import { getCumulativeSupply } from "../../dist/consensus/emission.js";
import { setQuantumVerifierMode } from "../../dist/crypto/pq.js";
import { JGCNode } from "../../dist/network/node.js";
import { connectToPeers, startP2PServer } from "../../dist/network/transport.js";
import { MessageType as MT } from "../../dist/types/index.js";

const checkpoint = { height: 4368, hash: "224388067ef7f682bab204fc386dc62ac037fdab4b1c4ee0172fa4ed3ace5999" };
const genesis = { height: 0, hash: TESTNET_GENESIS_HASH };
const minute = 60_000;
export class SoakError extends Error {}
export function check(ok, message) {
  if (!ok) throw new SoakError(message);
}

export function privateSeed(value) {
  check(typeof value === "string" && value.length <= 512 &&
    /^wss:\/\/[a-z0-9.-]+\.[a-z]+(:\d{1,5})?(\/[a-z0-9._~/-]*)?$/i.test(value) &&
    URL.canParse(value) && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
    "Use the private secure address from the maintainer. No passwords or query strings.");
  return new URL(value).href;
}

export function testNode(dataDir, Node = JGCNode) {
  setQuantumVerifierMode("simnet");
  return new Node({
    ...network, dataDir, listenPort: 0, rpcPort: 0, maxPeers: 1, requireNetworkIdentity: true,
    enableBroker: false, junctionGeneratorMode: false, seedOnly: true,
  }, createNetworkGenesis(network));
}

// Be a client only. Never announce addresses, relay data, serve blocks or submit work.
const allowed = new Set([MT.VERSION, MT.VERACK, MT.GETHEADERS, MT.GETDATA, MT.PING, MT.PONG]);
class Observer extends JGCNode {
  connectPeer(peer) {
    const client = { ...peer, send: msg => allowed.has(msg.type) ? peer.send(msg) : Promise.resolve() };
    this.client = client;
    return super.connectPeer(client);
  }

  async processMessage(id, msg) {
    await super.processMessage(id, msg);
    if (msg.type === MT.PONG && id === this.client.info.peerId && this.verifiedOutboundPeerCount() === 1 &&
        msg.payload?.nonce === this.pending) this.pending = undefined;
  }

  ping() {
    this.pending = randomInt(2 ** 46);
    void this.client.send({ type: MT.PING, payload: { nonce: this.pending },
      timestamp: Math.floor(Date.now() / 1000), senderPublicKey: "unknown", signature: "0".repeat(128) });
  }
}

function anchor(node, expected) {
  const block = node.getBlockAtHeight(expected.height);
  check(block && hashBlockHeader(block.header) === expected.hash, "Checkpoint mismatch. Stop and contact the maintainer.");
}

function tip(node) {
  const { tipHeight: height, tipHash: hash } = node.getChainInfo();
  let total = node.getEpochState().pendingRewardPool;
  for (const { entry } of node.getUTXOSet().entries()) total += entry.value;
  check(total === getCumulativeSupply(height + 1), "Supply check failed.");
  return { height, hash };
}

// A suspended laptop, long event-loop stall or clock change invalidates the watch.
export function watchClock(wall = Date.now(), start = performance.now()) {
  let last = 0;
  return (time = Date.now(), now = performance.now()) => {
    const elapsed = now - start;
    check(elapsed >= last && elapsed - last <= 5000 && Math.abs(time - wall - elapsed) <= 3000,
      "Timing gap. Keep the computer awake and start a fresh run.");
    last = elapsed;
    return elapsed;
  };
}

async function watch(node, duration, connected, pause, say, replyMs) {
  const elapsed = watchClock();
  async function probe() {
    const deadline = elapsed() + replyMs;
    node.ping();
    do {
      await pause();
      check(connected(), "Connection lost. Run incomplete.");
      check(elapsed() < deadline, "Seed stopped responding. Run incomplete.");
    } while (node.pending !== undefined);
  }
  await probe();
  const start = tip(node);
  say("Watching from block " + start.height + ".");
  const begin = elapsed();
  let next = 30_000, report = minute;
  while (elapsed() - begin < duration) {
    await pause();
    check(connected(), "Connection lost. Run incomplete.");
    if (elapsed() - begin >= next) {
      await probe();
      next += 30_000;
    }
    if (elapsed() - begin >= report) {
      say("Connected " + Math.floor((elapsed() - begin) / minute) + " min. Block " + node.getChainInfo().tipHeight + ".");
      report += duration > 60 * minute ? 15 * minute : minute;
    }
  }
  await probe();
  anchor(node, start);
  return start;
}

// A new observer reads the same temporary block store on each pass. No discovery
// dialer or background reconnect can bridge a gap in the measured interval.
export async function observe({ url, duration, signal, say = () => {}, localAnchor = genesis,
  handshakeMs = 120_000, replyMs = 15_000 }) {
  const local = /^ws:\/\/127\.0\.0\.1:\d+$/.test(url);
  if (!local) {
    url = privateSeed(url);
    check([10, 60, 1440, 4320].includes(duration / minute), "Choose a listed duration.");
  }
  const trusted = local ? localAnchor : checkpoint;
  const pause = () => sleep(local ? 20 : 500);
  const running = () => check(!signal?.aborted, "Stopped. No completed run.");
  running();
  const dir = mkdtempSync(join(tmpdir(), "jg-soak-"));
  async function pass(node, previous) {
    running();
    let incompatible = false, lost = false;
    node.on("peer:incompatible", () => { incompatible = true; });
    node.on("peer:disconnect", () => { lost = true; });
    const links = connectToPeers(node, [url], { retryMs: 2_147_483_647 });
    const connected = () => {
      running();
      check(!incompatible, "Wrong network. Stop and contact the maintainer.");
      check(!lost, "Connection lost. Run incomplete.");
      return node.verifiedOutboundPeerCount() === 1;
    };
    try {
      const begin = performance.now();
      let bucket = -1;
      while (!connected()) {
        check(performance.now() - begin < handshakeMs, "No verified handshake. Check the invitation and connection.");
        await pause();
      }
      const { startHeight: height, bestBlock: hash } = node.client.info;
      check(Number.isSafeInteger(height) && height >= (previous ?? trusted).height, "Seed behind checkpoint.");
      say("Handshake verified. Catching up to block " + height + ".");
      while (node.getChainInfo().tipHeight < height) {
        check(connected(), "Connection lost. Run incomplete.");
        check(performance.now() - begin < 35 * minute, "Sync timed out. Run incomplete.");
        const current = node.getChainInfo().tipHeight;
        if (Math.floor(current / 500) !== bucket) {
          bucket = Math.floor(current / 500);
          say("Synced through block " + current + ".");
        }
        await pause();
      }
      anchor(node, { height, hash });
      anchor(node, trusted);
      if (previous) anchor(node, previous);
      const start = previous && await watch(node, duration, connected, pause, say, replyMs);
      check(connected(), "Connection lost. Run incomplete.");
      anchor(node, trusted);
      return { start, end: tip(node) };
    } finally {
      links.close();
      if (node.client) node.disconnectPeer(node.client.info.peerId);
    }
  }
  function reopen(expected) {
    const node = testNode(dir, Observer);
    const replay = tip(node);
    check(node.peerCount() === 0 && replay.height === expected.height && replay.hash === expected.hash,
      "Offline restart failed. Run incomplete.");
    anchor(node, trusted);
    return node;
  }
  try {
    const first = await pass(testNode(dir, Observer));
    const offline = reopen(first.end);
    say("Offline restart passed at block " + first.end.height + ". Reconnecting.");
    const { start, end } = await pass(offline, first.end);
    anchor(reopen(end), start);
    running();
    return { minutes: duration / minute, from: start.height, to: end.height, blocks: end.height - start.height };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

export async function selfTest(signal) {
  const server = await startP2PServer(testNode(), 0);
  try {
    await observe({ url: "ws://127.0.0.1:" + server.port, duration: 400, signal });
  } finally { await server.close(); }
}
