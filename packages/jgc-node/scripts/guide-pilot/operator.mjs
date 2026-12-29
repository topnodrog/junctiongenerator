// Separate operator source. Never bundle this with the worker kit.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TESTNET_NETWORK } from "../../dist/config/networks.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { check, checkPending, createRound, parseRound } from "./batch.mjs";
import { groups, privateSeed, remaining, session } from "./network.mjs";

// Requires a sole operator agreed outside the protocol. One group at a time.
// A side branch, lost peer or unrelated work invalidates the whole attempt.
export async function coordinate(options, ready) {
  const { round, timeout, announce } = options;
  check(!round.slot, "Use the organizer code.");
  const parts = groups(round.count);
  const local = options.url.startsWith("ws://127.0.0.1:");
  const { offline } = await session(options, round.height, async (node, connected, pause) => {
    const peer = connected();
    const used = new Set();
    const producer = new DesignatedBlockProducer(node);
    for (const [index, slots] of parts.entries()) {
      const expected = node.getChainInfo().tipHash;
      check(node.getChainInfo().tipHeight === round.height + index && peer.startHeight === round.height,
        "The testnet has advanced. Confirm the sole producer and a new checkpoint.");
      check(!node.getPendingProofs().length, "Work arrived before this group was ready.");
      const time = remaining(timeout ?? 35 * 60_000);
      let previous = 0;
      ready(slots);
      for (;;) {
        check(time() > 0, "Missing work. Check the current tip before retrying.");
        check(connected() === peer && node.getChainInfo().tipHash === expected, "Peer or chain changed.");
        check(!node.getMempool().length && !node.getPendingAuditVerdicts().length, "Unrelated transactions or audits.");
        const pending = node.getPendingProofs();
        if (pending.length !== previous) {
          checkPending(node, round, slots, used);
          previous = pending.length;
          announce?.(previous + " of " + slots.length + " expected commitments received.");
        }
        const due = node.getTipHeader().timestamp + TESTNET_NETWORK.targetBlockIntervalSec;
        if (pending.length === slots.length && (local || Date.now() >= due * 1000)) {
          check(checkPending(node, round, slots, used), "Missing commitments.");
          const block = await producer.tickNow();
          check(block && block.header.prevHash === expected && block.computeProofs.length === slots.length,
            "Block production failed. Check the current tip.");
          for (const item of pending) used.add(item.minerAddress);
          announce?.("Submitted test block " + block.header.height + ". Check the workers received it.");
          break;
        }
        await pause();
      }
      await pause();
    }
    check(used.size === round.count, "Incomplete group.");
  });
  return offline.getChainInfo();
}

async function main({ ask, say, signal }) {
  const mode = process.argv[2];
  check(["--observe", "--one-round"].includes(mode), "Choose --observe or --one-round. No connection made.");
  const round = mode === "--observe"
    ? createRound(2, Number(await ask("Trusted height")), await ask("Trusted block hash"))
    : parseRound(await ask("Private G1 organizer code"));
  check(round.height > 0, "A recent trusted testnet checkpoint is required.");
  say("Confirm block " + round.height + " and hash " + round.hash + " independently.");
  const url = privateSeed(await ask("Private WSS address"));
  const options = { round, url, signal, announce: say, singleDial: true };
  let tip;
  if (mode === "--observe") {
    check(await ask("Type OBSERVE to sync without producing") === "OBSERVE", "Cancelled.");
    const { offline } = await session(options, round.height, async node => {
      const { tipHeight, tipHash } = node.getChainInfo();
      say("Verified outbound peers " + node.verifiedOutboundPeerCount() + ". Checkpoint and supply matched.");
      say("Online tip " + tipHeight + " " + tipHash);
    });
    say("Restart peers " + offline.peerCount() + ". Checkpoint and supply matched.");
    tip = offline.getChainInfo();
  } else {
    say("This will broadcast up to " + groups(round.count).length + " new testnet blocks. Never run a second producer.");
    check(await ask("Type SOLE PRODUCER only with explicit approval") === "SOLE PRODUCER", "Cancelled.");
    tip = await coordinate(options, slots => say("Call assignments " + slots.join(", ") + " only after prior workers disconnect and reply."));
    say("Confirm the block on a separate observer and review the actual answers before recording success.");
  }
  say("Local offline replay reached " + tip.tipHeight + " " + tip.tipHash);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { command } = await import("./terminal.mjs");
  await command(main);
}
