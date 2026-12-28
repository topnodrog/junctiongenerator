import { createHash, createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeVectorDot } from "../../dist/broker/assigned-work.js";
import { TESTNET_NETWORK, TESTNET_GENESIS_HASH } from "../../dist/config/networks.js";
import { hashBlockHeader } from "../../dist/consensus/block.js";
import { BLOCKS_PER_EPOCH, decodeDifficultyBits } from "../../dist/consensus/emission.js";
import { pqAddressFromPublicKey, pqGenerateKeyPair, pqVerifyContributionSignature } from "../../dist/crypto/pq-signatures.js";
import { generateContribution } from "../../dist/miner/miner.js";
import { ComputeTaskType } from "../../dist/types/index.js";

// Only these messages can reach the terminal. Never print a rejected value.
export class PilotError extends Error {}
export function check(ok, message) { if (!ok) throw new PilotError(message); }

const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const data = JSON.parse(readFileSync(new URL("./guides.json", import.meta.url), "utf8"));
const index = digest(data);
check(index === "83b38381d57c257632f10e2af81e101d06a301da97d4e070f6f6b497cbf1fd10", "Guide index changed.");
const topics = Object.keys(data.topics);
const circuit = "PQ_CIRCUIT_COMMERCIAL_V1";
const hex = /^[a-f0-9]{64}$/;
export const lastHeight = job => job.height + 6;

export function createRound(count, height, hash) {
  return parseRound(["G1", count, height, hash, randomBytes(16).toString("hex")].join("."));
}
export function parseRound(code) {
  check(typeof code === "string" && /^G1\.[2-5]\.(0|[1-9]\d{0,8})\.[a-f0-9]{64}\.[a-f0-9]{32}$/.test(code), "Invalid round code.");
  const [, count, height, hash] = code.split(".");
  check(Number(height) !== 0 || hash === TESTNET_GENESIS_HASH, "Wrong testnet genesis.");
  return { code, count: Number(count), height: Number(height), hash };
}

// Each worker gets a single assignment. Only the organizer retains the
// master round code. A forwarded invitation can still be used by its holder.
export function invite(round, slot) {
  check(Number.isInteger(slot) && slot >= 1 && slot <= round.count, "Use your assigned number.");
  if (round.slot !== undefined) {
    check(round.slot === slot, "Invitation does not cover this assignment.");
    return round.code;
  }
  const token = createHmac("sha256", round.code).update("jg-guide-pilot/" + slot).digest("hex").slice(0, 32);
  return ["W1", slot, round.count, round.height, round.hash, token].join(".");
}

export function parseInvite(code) {
  const match = typeof code === "string" && code.length < 128 && /^W1\.([1-5])\.(.+)$/.exec(code);
  check(match, "Use the worker invitation.");
  const round = parseRound("G1." + match[2]);
  const slot = Number(match[1]);
  check(slot <= round.count, "Assignment outside the round.");
  return { ...round, code, slot };
}

function rows(round, slot) {
  check(Number.isInteger(slot) && slot >= 1 && slot <= round.count, "Use your assigned number.");
  return data.files.filter((_, i) => i % round.count === slot - 1);
}

// Exact weighted term frequencies. Ties keep the original public guide order.
function scores(round, slot) {
  return rows(round, slot).flatMap(file => topics.map((_, i) => {
    const frequency = file.counts.slice(i * 5, i * 5 + 5).map((n, j) =>
      Math.round(10000 * n / file.words) + (file.titles.includes(i * 5 + j) ? 100 : 0));
    return Number(executeVectorDot(frequency, [3, 3, 2, 2, 1]));
  }));
}

export function commitment(round, slot, values, height, parent, key) {
  return digest(["jg-guide-pilot/v1", TESTNET_NETWORK.chainId, index, invite(round, slot), slot, values, height, parent, key]);
}

export function work(round, slot, tip, difficultyBits) {
  check(tip.tipHeight >= round.height && tip.tipHeight < lastHeight(round), "Outside the six-block round.");
  const height = tip.tipHeight + 1;
  const values = scores(round, slot);
  const { publicKey, privateKey } = pqGenerateKeyPair();
  const task = commitment(round, slot, values, height, tip.tipHash, publicKey);
  // One standard simulated testnet weight. Only the scores are real work.
  const receipt = generateContribution({
    publicKey, secretKey: privateKey, minerAddress: pqAddressFromPublicKey(publicKey),
    circuitId: circuit, taskType: ComputeTaskType.COMMERCIAL,
  }, Math.ceil(decodeDifficultyBits(difficultyBits)), height % BLOCKS_PER_EPOCH, height, task);
  return { receipt, slot, values, height };
}

export function answer(job, block) {
  check(block?.header.height === job.height && block.computeProofs.some(c =>
    c.publicKey === job.receipt.publicKey && c.proof.taskCommitment === job.receipt.proof.taskCommitment
    && c.signature === job.receipt.signature), "No matching receipt in the new block.");
  // The reply contains only public scores and references to this test block.
  return ["A1", job.slot, job.height, hashBlockHeader(block.header), job.receipt.proof.taskCommitment, ...job.values].join(".");
}

export function parseAnswer(line) {
  check(typeof line === "string" && line.length <= 800, "Invalid answer.");
  const [tag, slot, h, block, task, ...values] = line.split(".");
  check(tag === "A1" && /^[1-5]$/.test(slot) && /^[1-9]\d{0,9}$/.test(h) && hex.test(block) && hex.test(task)
    && values.length && values.every(s => /^(0|[1-9]\d{0,5})$/.test(s)), "Invalid answer.");
  return { slot: Number(slot), height: Number(h), block, task, values: values.map(Number) };
}

export function checkAnchor(node, round) {
  const base = node.getBlockAtHeight(round.height);
  check(base && hashBlockHeader(base.header) === round.hash, "Trusted checkpoint mismatch.");
}

// The proof format alone cannot verify a calculation. Re-execute each answer
// and check its signed commitment on this verifier's own active testnet chain.
export function review(node, round, lines) {
  checkAnchor(node, round);
  check(lines.length <= round.count, "Too many answers.");
  const keys = new Set();
  const seen = new Set();
  const ranked = new Map();
  for (const line of lines) {
    const { slot, height, block, task, values } = parseAnswer(line);
    check(!seen.has(slot), "Duplicate assignment.");
    check(height > round.height && height <= lastHeight(round), "Answer outside the round.");
    const included = node.getBlockAtHeight(height);
    check(included && hashBlockHeader(included.header) === block, "Answer block missing or replaced.");
    const receipt = included.computeProofs.find(r => r.proof.taskCommitment === task);
    check(receipt && receipt.proof.circuitId === circuit && receipt.proof.taskType === ComputeTaskType.COMMERCIAL
      && pqVerifyContributionSignature(receipt, height),
      "Signed receipt missing or invalid.");
    check(!keys.has(receipt.minerAddress), "Repeated signing key.");
    check(task === commitment(round, slot, values, height, included.header.prevHash, receipt.publicKey),
      "Answer does not match this round.");
    check(JSON.stringify(values) === JSON.stringify(scores(round, slot)), "Scores did not reproduce.");
    keys.add(receipt.minerAddress);
    seen.add(slot);
    rows(round, slot).forEach((file, i) => ranked.set(file, values.slice(i * topics.length, (i + 1) * topics.length)));
  }
  const missing = Array.from({ length: round.count }, (_, i) => i + 1).filter(s => !seen.has(s));
  const summary = { complete: !missing.length, verified: keys.size, missing, guides: ranked.size, scores: ranked.size * topics.length };
  if (missing.length) return summary;
  const best = Object.fromEntries(topics.map((topic, i) => {
    const winner = data.files.reduce((a, b) => ranked.get(b)[i] > ranked.get(a)[i] ? b : a);
    return [topic, winner.path];
  }));
  return { ...summary, revision: data.revision, best };
}

// Only the private operator has the group code. Recompute the exact expected
// commitments before allowing the designated testnet producer to build.
export function checkPending(node, round, slots, used) {
  const { tipHash, tipHeight } = node.getChainInfo();
  const pending = node.getPendingProofs();
  check(pending.length <= slots.length, "Extra pending work. Stop this round.");
  const expected = new Set(slots);
  const weight = Math.ceil(decodeDifficultyBits(node.getCurrentDifficultyBits()));
  for (const item of pending) {
    const { publicKey, proof, minerAddress } = item;
    const slot = slots.find(n => proof.taskCommitment ===
      commitment(round, n, scores(round, n), tipHeight + 1, tipHash, publicKey));
    check(expected.delete(slot) && !used.has(minerAddress) && proof.tflopsWeight === weight &&
      proof.circuitId === circuit && proof.taskType === ComputeTaskType.COMMERCIAL &&
      pqVerifyContributionSignature(item, tipHeight + 1), "Unexpected receipt. Stop this round.");
  }
  return expected.size === 0;
}
