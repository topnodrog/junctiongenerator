// Public CI data only. Recreate one test block without any volunteer input or live seed.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { TESTNET_GENESIS_HASH } from "../../dist/config/networks.js";
import { pqAddressFromPublicKey } from "../../dist/crypto/pq-signatures.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { startP2PServer } from "../../dist/network/transport.js";
import { answer, check, checkPending, parseRound } from "./batch.mjs";
import { run, testNode } from "./network.mjs";

export const workers = ["Windows", "macOS", "Linux"];
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export function hostedRound({ revision, id, attempt }) {
  check(typeof revision === "string" && /^[0-9a-f]{40}$/.test(revision) &&
    [id, attempt].every(s => typeof s === "string" && /^[1-9]\d{0,19}$/.test(s)), "Invalid run context.");
  const nonce = hash(["jg-guide-ci/v1", revision, id, attempt].join("/")).slice(0, 32);
  return parseRound(["G1", workers.length, 0, TESTNET_GENESIS_HASH, nonce].join("."));
}

export function read(file, limit) {
  const stat = statSync(file);
  check(stat.isFile() && stat.size <= limit, "Unexpected record size.");
  const bytes = readFileSync(file);
  check(bytes.length <= limit, "Oversized record.");
  return bytes;
}

export function publicBatch({ slot, values, receipt: { publicKey, proof, signature } }) {
  const { taskCommitment, proofBytes, circuitId, publicInputs, tflopsWeight, taskType, computeStartedAt } = proof;
  return { slot, values, publicKey, proof: { taskCommitment, proofBytes, circuitId, publicInputs,
    tflopsWeight, taskType, computeStartedAt }, signature };
}

async function validate(context, batches, saved) {
  const round = hostedRound(context);
  check(Array.isArray(batches) && batches.length === workers.length, "All three worker batches required.");
  const node = testNode();
  const jobs = batches.map((batch, i) => {
    const { slot, values, publicKey, proof, signature } = batch;
    check(slot === i + 1 && Array.isArray(values) && values.length === (slot === 3 ? 54 : 60) &&
      values.every(Number.isSafeInteger), "Unexpected assignment.");
    const receipt = { minerAddress: pqAddressFromPublicKey(publicKey), publicKey, proof, signature };
    const job = { slot, values, height: 1, receipt };
    check(JSON.stringify(batch) === JSON.stringify(publicBatch(job)), "Unexpected batch fields.");
    return job;
  });
  for (const job of jobs) check((await node.broadcastComputeProof(job.receipt)).ok, "Receipt admission failed.");
  check(checkPending(node, round, [1, 2, 3], new Set()), "Missing receipt.");
  let block;
  if (saved) {
    check(Number.isSafeInteger(saved.timestamp) && saved.timestamp > 0, "Invalid timestamp.");
    block = node.buildBlockCandidate(saved.timestamp);
    check(block.header.timestamp === saved.timestamp && (await node.submitBlock(block)).ok &&
      node.getChainInfo().tipHash === saved.blockHash, "Test block did not reproduce.");
  } else {
    block = await new DesignatedBlockProducer(node).tickNow();
  }
  check(block?.computeProofs.length === workers.length, "New test block missing.");
  const lines = jobs.map(job => answer(job, block));
  const server = await startP2PServer(node, 0);
  try {
    const { result } = await run({ url: "ws://127.0.0.1:" + server.port, round, lines, timeout: 30_000 });
    check(result.complete && result.verified === 3 && result.scores === 174 && result.guides === 29,
      "Incomplete guide verification.");
    const record = { format: "jg-guide-ci/v1", revision: context.revision, id: context.id, attempt: context.attempt,
      timestamp: block.header.timestamp, blockHash: node.getChainInfo().tipHash, batches };
    return { result, bytes: Buffer.from(JSON.stringify(record) + "\n"), blockHash: record.blockHash, block };
  } finally { await server.close(); }
}

export const collect = (context, batches) => validate(context, batches);
export async function verifiedReplay(bytes, expectedHash) {
  check(bytes.length <= 128 * 1024 && hash(bytes) === expectedHash, "Check the published record hash.");
  const record = JSON.parse(bytes.toString("utf8"));
  check(record.format === "jg-guide-ci/v1", "Wrong record version.");
  const checked = await validate(record, record.batches, record);
  check(checked.bytes.equals(bytes), "Unexpected record contents.");
  return checked;
}

export const replay = async (bytes, expectedHash) => (await verifiedReplay(bytes, expectedHash)).result;

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log = console.debug = console.info = console.warn = console.error = () => {};
  try {
    const result = await replay(read(process.argv[2], 128 * 1024), process.argv[3]);
    process.stdout.write("Replayed three signed CI batches after offline restart.\n" + JSON.stringify(result, null, 2) + "\n");
  } catch {
    process.stderr.write("Replay failed. Check the record, published SHA-256 and source revision.\n");
    process.exitCode = 1;
  }
}
