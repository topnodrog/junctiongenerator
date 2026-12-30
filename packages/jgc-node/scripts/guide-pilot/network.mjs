import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { TESTNET_NETWORK as network, TESTNET_GENESIS_HASH, createNetworkGenesis } from "../../dist/config/networks.js";
import { hashBlockHeader } from "../../dist/consensus/block.js";
import { setQuantumVerifierMode } from "../../dist/crypto/pq.js";
import { JGCNode } from "../../dist/network/node.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { getCumulativeSupply } from "../../dist/consensus/emission.js";
import { connectToPeers, startP2PServer } from "../../dist/network/transport.js";
import { answer, check, checkAnchor, createRound, invite, lastHeight, parseAnswer, parseInvite, review, work } from "./batch.mjs";

export function testNode(dataDir) {
  setQuantumVerifierMode("simnet");
  return new JGCNode({
    ...network, dataDir, listenPort: 0, rpcPort: 0, maxPeers: 8,
    enableBroker: false, junctionGeneratorMode: false, requireNetworkIdentity: true, seedOnly: true,
  }, createNetworkGenesis(network));
}

export function privateSeed(value) {
  check(typeof value === "string" && value.length <= 512 && /^wss:\/\/[a-z0-9.-]+(:[0-9]{1,5})?(\/[a-z0-9._~/-]*)?$/i.test(value)
    && URL.canParse(value) && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", "Use the private secure seed without credentials or query parameters.");
  return new URL(value).href;
}

function conserved(node) {
  let accounted = node.getEpochState().pendingRewardPool;
  for (const { entry } of node.getUTXOSet().entries()) accounted += entry.value;
  check(accounted === getCumulativeSupply(node.getChainInfo().tipHeight + 1), "Supply check failed.");
}

export function remaining(ms) {
  const wall = Date.now(), start = performance.now();
  return () => ms - Math.max(Date.now() - wall, performance.now() - start);
}

// One outbound peer only. No wallet, discovery dialer, inbound listener or
// public status endpoint. A fresh directory keeps old answers out of this run.
export async function session({ url, round, signal, timeout, singleDial, announce = () => {} }, through, action) {
  const local = /^ws:\/\/127\.0\.0\.1:\d+$/.test(url);
  if (!local) {
    privateSeed(url);
    check(round.height > 0, "Use a recent trusted checkpoint.");
  }
  check(!signal?.aborted, "Stopped.");
  const dir = mkdtempSync(join(tmpdir(), "jg-guide-"));
  let links;
  try {
    const node = testNode(dir);
    let peer, incompatible = false;
    node.on("peer:connect", info => { peer = info; });
    node.on("peer:incompatible", () => { incompatible = true; });
    links = connectToPeers(node, [url], { retryMs: singleDial ? 36 * 60_000 : 3000 });
    const handshake = remaining(120_000);
    const sync = remaining(timeout ?? 35 * 60_000);
    const pause = () => sleep(local ? 30 : 1000);
    let online = false, bucket = -1;
    function connected() {
      check(!signal?.aborted, "Stopped.");
      check(!incompatible, "Seed has a different network identity.");
      if (node.verifiedOutboundPeerCount() !== 1) {
        check(!singleDial || !online, "Verified connection lost.");
        return;
      }
      online = true;
      check(Number.isSafeInteger(peer.startHeight) && peer.startHeight >= 0, "Invalid greeting height.");
      check(!singleDial || peer.startHeight >= round.height, "Seed is behind the trusted checkpoint.");
      if (node.getChainInfo().tipHeight < Math.max(through, peer.startHeight)) return;
      const advertised = node.getBlockAtHeight(peer.startHeight);
      check(advertised && hashBlockHeader(advertised.header) === peer.bestBlock, "Seed checkpoint changed.");
      checkAnchor(node, round);
      return peer;
    }
    while (!connected()) {
      check(online || handshake() > 0, "No verified seed handshake.");
      check(sync() > 0, "Sync deadline reached.");
      const height = node.getChainInfo().tipHeight;
      if (Math.floor(height / 500) !== bucket) {
        bucket = Math.floor(height / 500);
        announce("Synced through block " + height + ".");
      }
      await pause();
    }
    conserved(node);
    const outcome = await action(node, connected, pause);
    check(connected(), "Verified connection lost.");
    links.close();
    links = undefined;
    const offline = testNode(dir);
    check(offline.peerCount() === 0 && offline.getChainInfo().tipHash === node.getChainInfo().tipHash, "Offline replay differs.");
    conserved(offline);
    checkAnchor(offline, round);
    return { outcome, offline };
  } finally {
    links?.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function run(options) {
  const { round, slot, lines, announce, timeout } = options;
  const heights = lines?.map(line => parseAnswer(line).height) ?? [];
  check(!lines || (lines.length > 0 && lines.length <= round.count &&
    heights.every(h => h > round.height && h <= lastHeight(round))), "Check the answer count and heights.");
  const through = Math.max(round.height, ...heights);
  const { outcome: reply, offline } = await session(options, through, async (node, connected, pause) => {
    if (lines) return;
    const job = work(round, slot, node.getChainInfo(), node.getCurrentDifficultyBits());
    const left = remaining(timeout ?? 20 * 60_000);
    let sentTo;
    for (;;) {
      check(left() > 0, "No matching block before the deadline.");
      const peer = connected();
      if (peer && node.getChainInfo().tipHeight >= job.height) return answer(job, node.getBlockAtHeight(job.height));
      if (peer && sentTo !== peer) {
        check((await node.broadcastComputeProof(job.receipt)).ok, "Local receipt rejected.");
        sentTo = peer;
        announce?.("Scored " + job.values.length + " entries. Waiting for inclusion in block " + job.height + ".");
      }
      await pause();
    }
  });
  return { result: review(offline, round, lines ?? [reply]), reply };
}

// A relay can see one host. Leave room for the operator and one observer.
export function groups(count) {
  const slots = Array.from({ length: count }, (_, i) => i + 1);
  return Array.from({ length: Math.ceil(count / 2) }, (_, i) => slots.slice(2 * i, 2 * i + 2));
}

// One computer only. No field seed or external connection.
export async function rehearse(count = 2, announce) {
  const round = createRound(count, 0, TESTNET_GENESIS_HASH);
  const producer = testNode();
  const listener = await startP2PServer(producer, 0);
  const settings = { url: "ws://127.0.0.1:" + listener.port, timeout: 15_000 };
  const lines = [];
  try {
    for (const slots of groups(count)) {
      const jobs = slots.map(slot => run({ ...settings, round: parseInvite(invite(round, slot)), slot }));
      const finished = Promise.allSettled(jobs);
      try {
        const left = remaining(12_000);
        while (producer.getPendingProofs().length < slots.length && left() > 0) await sleep(30);
        check(producer.getPendingProofs().length === slots.length, "Missing rehearsal receipt.");
        check(await new DesignatedBlockProducer(producer).tickNow(), "Rehearsal block rejected.");
        lines.push(...(await Promise.all(jobs)).map(j => j.reply));
      } finally { await finished; }
    }
    announce?.("Local test work saved. Checking replies on a fresh observer.");
    return (await run({ ...settings, round, lines })).result;
  } finally { await listener.close(); }
}
