/** Public inputs only. A testnet signature binds each batch, replay checks the work. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { executeVectorDot } from "../dist/broker/assigned-work.js";
import { sha256Canonical as digest } from "../dist/config/mainnet-launch-control.js";
import { createNetworkGenesis, TESTNET_NETWORK as network } from "../dist/config/networks.js";
import { decodeDifficultyBits } from "../dist/consensus/emission.js";
import { pqAddressFromPublicKey, pqGenerateKeyPair, PQ_SIZES } from "../dist/crypto/pq-signatures.js";
import { setQuantumVerifierMode } from "../dist/crypto/pq.js";
import { generateContribution } from "../dist/miner/miner.js";
import { JGCNode } from "../dist/network/node.js";
import { ComputeTaskType } from "../dist/types/index.js";

const roots = { Linux: "docs/mainnet", Windows: "packages/jgc-node/docs" };
const topics = {
  observe: "observer node sync seed connection",
  recover: "wallet recovery words backup restore",
  work: "assigned job lease signed settlement",
  privacy: "shielded payments privacy recipient nullifier",
  review: "independent reviewer report review disclosure",
  release: "gate closure evidence ledger release",
};
const root = fileURLToPath(new URL("../../../", import.meta.url));
const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], { cwd: root, encoding: "utf8", maxBuffer: 512 * 1024 });
const genesis = createNetworkGenesis(network);
const weight = Math.ceil(decodeDifficultyBits(genesis.header.difficultyBits) / 2);
const circuit = "PQ_CIRCUIT_COMMERCIAL_V1";

// Read tracked public markdown from the commit, never the working directory.
export function score({ commit, run, attempt }, shard) {
  assert.ok(/^(?!0{40})[0-9a-f]{40}$/.test(commit), "invalid revision");
  assert.ok(/^[1-9]\d{0,18}$/.test(run) && /^[1-9]\d{0,5}$/.test(attempt), "invalid run");
  assert.ok(Object.hasOwn(roots, shard));
  const files = git("ls-tree", "-z", commit + ":" + roots[shard]).split("\0")
    .map(row => /^100(?:644|755) blob [0-9a-f]{40}\t([A-Z0-9_-]+\.md)$/.exec(row)?.[1]).filter(Boolean).sort();
  assert.ok(files.length > 0 && files.length <= 128);
  const documents = files.map(name => {
    const path = roots[shard] + "/" + name;
    const text = git("show", commit + ":" + path);
    const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
    const title = text.match(/^# (.+)$/m)?.[1].toLowerCase().match(/[a-z]+/g) ?? [];
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    const scores = Object.values(topics).map(query => {
      const terms = query.split(" ");
      // Per 10,000 words, with a one percentage point title boost.
      const frequency = terms.map(term => (title.includes(term) ? 100 : 0)
        + Math.round(10000 * (counts.get(term) ?? 0) / Math.max(1, words.length)));
      return Number(executeVectorDot(frequency, [3, 3, 2, 2, 1]));
    });
    return { path, source: digest(text), scores };
  });
  return { kind: "jg-guide-search/v1", commit, run, attempt, shard, topics, documents };
}

export function signBatch(batch) {
  const { publicKey, privateKey } = pqGenerateKeyPair();
  const { proof, signature } = generateContribution({
    publicKey, secretKey: privateKey, minerAddress: pqAddressFromPublicKey(publicKey),
    taskType: ComputeTaskType.COMMERCIAL, circuitId: circuit,
  }, weight, 1, 1, digest(batch));
  return { batch, publicKey, proof, signature };
}

// Never put rejected values in Actions logs. The embedded proof is JSON too.
function parse(text) {
  try { return JSON.parse(text); } catch { throw new Error("invalid public JSON"); }
}
function hex(value, bytes) {
  return typeof value === "string" && value.length === bytes * 2 && /^[0-9a-f]+$/.test(value);
}
export function checkPublicReceipt(result, expected) {
  const { batch, publicKey, signature, proof } = result;
  assert.ok(same(batch, expected), "guide scores did not reproduce");
  const { commit, run, attempt, shard, documents } = batch;
  assert.ok(same(batch, { kind: "jg-guide-search/v1", commit, run, attempt, shard, topics,
    documents: documents.map(({ path, source, scores }) => ({ path, source, scores })),
  }), "unexpected batch fields");
  assert.ok(hex(publicKey, PQ_SIZES.publicKey) && hex(signature, PQ_SIZES.signature), "invalid signer");
  const taskCommitment = digest(expected);
  const { computeStartedAt, proofBytes } = proof;
  assert.ok(typeof computeStartedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(computeStartedAt),
    "invalid receipt time");
  const { witnessRoot, queries } = parse(proofBytes);
  assert.ok(hex(witnessRoot, 32) && Array.isArray(queries) && queries.length === 16, "invalid simulation receipt");
  const openings = queries.map(({ index, leaf, path }) => {
    assert.ok(Number.isInteger(index) && index >= 0 && index < 32 && hex(leaf, 32)
      && Array.isArray(path) && path.length === 5 && path.every(h => hex(h, 32)), "invalid opening");
    return { index, leaf, path };
  });
  const encoded = JSON.stringify({ scheme: "PQ-HASH-IOP-v1", circuitId: circuit, outputCommitment: taskCommitment,
    witnessRoot, tflopsWeight: weight, queries: openings });
  assert.ok(same(result, { batch, publicKey, signature, proof: {
    taskCommitment, proofBytes: encoded, circuitId: circuit, tflopsWeight: weight, computeStartedAt,
    publicInputs: [taskCommitment, String(weight), "0"], taskType: ComputeTaskType.COMMERCIAL,
  } }), "unexpected public receipt fields");
}

function isolatedNode(dataDir) {
  setQuantumVerifierMode("simnet");
  return new JGCNode({
    ...network, dataDir, requireNetworkIdentity: true, listenPort: 0, rpcPort: 0,
    maxPeers: 2, enableBroker: false, junctionGeneratorMode: false,
  }, genesis);
}

export async function combine(context, results, node = isolatedNode(), timestamp) {
  const shards = Object.keys(roots);
  assert.ok(results.length === shards.length, "two batches required");
  assert.ok(results[0].publicKey !== results[1].publicKey, "distinct signing keys required");
  const documents = [];
  const receipts = [];
  for (const [index, shard] of shards.entries()) {
    const { batch, publicKey, proof, signature } = results[index];
    checkPublicReceipt(results[index], score(context, shard));
    const receipt = { proof, signature, publicKey, minerAddress: pqAddressFromPublicKey(publicKey) };
    const admission = await node.broadcastComputeProof(receipt);
    assert.ok(admission.ok, "signed receipt rejected");
    receipts.push({ shard, documents: batch.documents.length, commitment: proof.taskCommitment });
    documents.push(...batch.documents);
  }
  const block = node.buildBlockCandidate(timestamp);
  assert.equal(block.computeProofs.length, shards.length);
  assert.deepEqual(block.computeProofs.map(c => c.proof.taskCommitment).sort(), receipts.map(r => r.commitment).sort());
  assert.ok((await node.submitBlock(block)).ok, "isolated block rejected");
  const guides = Object.fromEntries(Object.keys(topics).map((topic, i) => {
    const best = documents.reduce((a, b) => b.scores[i] > a.scores[i] ? b : a);
    assert.ok(best.scores[i] > 0);
    return [topic, best.path];
  }));
  return {
    kind: "jg-guide-results/v1", commit: context.commit, run: context.run, attempt: context.attempt,
    receipts, scores: documents.length * Object.keys(topics).length, guides,
    isolatedTestnet: { height: block.header.height, timestamp: block.header.timestamp,
      hash: node.getChainInfo().tipHash, computeRoot: block.header.computeRoot },
  };
}

function runContext() {
  const { GITHUB_SHA: commit, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  assert.equal(git("rev-parse", "HEAD").trim(), commit);
  return { commit, run, attempt };
}

const directory = ".tmp/guide-work/";
function read(name) {
  const path = directory + name + ".json";
  assert.ok(statSync(path).size <= 128 * 1024);
  const raw = readFileSync(path, "utf8");
  const value = parse(raw);
  if (name !== "guide-results") assert.ok(JSON.stringify(value) === raw, "noncanonical receipt file");
  return value;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const context = runContext();
  const os = process.env.RUNNER_OS;
  mkdirSync(directory, { recursive: true });
  if (process.argv[2] === "score") {
    assert.equal(process.platform, os === "Windows" ? "win32" : "linux");
    const batch = score(context, os);
    const result = signBatch(batch);
    checkPublicReceipt(result, batch);
    writeFileSync(directory + os + ".json", JSON.stringify(result), { flag: "wx" });
    appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + digest(result) + "\n");
    console.log(os, batch.documents.length, "guides", digest(batch));
  } else if (process.argv[2] === "verify") {
    const report = read("guide-results");
    assert.ok(digest(report) === process.env.RESULT_DIGEST, "report digest mismatch");
    const storage = mkdtempSync(directory + "restart-");
    const replay = await combine(context, Object.keys(roots).map(read), isolatedNode(storage), report.isolatedTestnet.timestamp);
    assert.ok(same(replay, report), "report did not reproduce");
    assert.equal(isolatedNode(storage).getChainInfo().tipHash, report.isolatedTestnet.hash);
    const links = Object.entries(report.guides).map(([topic, path]) =>
      "- " + topic + " · [" + path.split("/").at(-1) + "](https://github.com/topnodrog/junctiongenerator/blob/" + context.commit + "/" + path + ")");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      "## Six questions, six public guides", "",
      report.receipts.map(r => r.shard + " ranked " + r.documents).join(" · ") + " · " + report.scores + " scores matched.",
      "", ...links, "", "GitHub hosted the jobs for one project. Both test receipts survived an isolated block replay and restart. No payments or launch approval.",
    ].join("\n") + "\n");
    console.log("Restart verified", report.isolatedTestnet.hash);
  } else {
    assert.equal(process.argv[2], "combine");
    const report = await combine(context, Object.keys(roots).map(read));
    const json = JSON.stringify(report, null, 2);
    writeFileSync(directory + "guide-results.json", json + "\n", { flag: "wx" });
    appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + digest(report) + "\n");
    console.log(json);
  }
}
