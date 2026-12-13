/** Public inputs only. A testnet signature binds each batch, replay checks the work. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { executeVectorDot } from "../dist/broker/assigned-work.js";
import { sha256Canonical as digest } from "../dist/config/mainnet-launch-control.js";
import { createNetworkGenesis, TESTNET_NETWORK as network } from "../dist/config/networks.js";
import { decodeDifficultyBits } from "../dist/consensus/emission.js";
import { pqAddressFromPublicKey, pqGenerateKeyPair } from "../dist/crypto/pq-signatures.js";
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
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 512 * 1024 });
const genesis = createNetworkGenesis(network);
const weight = Math.ceil(decodeDifficultyBits(genesis.header.difficultyBits) / 2);
const circuit = "PQ_CIRCUIT_COMMERCIAL_V1";

// Read tracked public markdown from the commit, never the working directory.
export function score({ commit, run, attempt }, shard) {
  assert.match(commit, /^(?!0{40})[0-9a-f]{40}$/);
  assert.ok(Object.hasOwn(roots, shard));
  const files = git("ls-tree", "--name-only", commit + ":" + roots[shard])
    .split("\n").filter(name => /^[A-Z0-9_-]+\.md$/.test(name)).sort();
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

function isolatedNode(dataDir) {
  setQuantumVerifierMode("simnet");
  return new JGCNode({
    ...network, dataDir, requireNetworkIdentity: true, listenPort: 0, rpcPort: 0,
    maxPeers: 2, enableBroker: false, junctionGeneratorMode: false,
  }, genesis);
}

export async function combine(context, results, node = isolatedNode(), timestamp) {
  const shards = Object.keys(roots);
  assert.equal(results.length, shards.length);
  const documents = [];
  const receipts = [];
  for (const [index, shard] of shards.entries()) {
    const { batch, publicKey, proof, signature } = results[index];
    assert.deepEqual(batch, score(context, shard), "guide scores did not reproduce");
    assert.equal(proof.taskCommitment, digest(batch));
    assert.equal(proof.tflopsWeight, weight);
    assert.equal(proof.circuitId, circuit);
    assert.equal(proof.taskType, ComputeTaskType.COMMERCIAL);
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
  assert.match(run, /^[1-9]\d{0,18}$/);
  assert.match(attempt, /^[1-9]\d{0,5}$/);
  return { commit, run, attempt };
}

const directory = ".tmp/guide-work/";
function read(name) {
  const path = directory + name + ".json";
  assert.ok(statSync(path).size <= 128 * 1024);
  return JSON.parse(readFileSync(path, "utf8"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const context = runContext();
  const os = process.env.RUNNER_OS;
  mkdirSync(directory, { recursive: true });
  if (process.argv[2] === "score") {
    assert.equal(process.platform, os === "Windows" ? "win32" : "linux");
    const result = signBatch(score(context, os));
    writeFileSync(directory + os + ".json", JSON.stringify(result), { flag: "wx" });
    console.log(os, result.batch.documents.length, "guides", digest(result.batch));
  } else if (process.argv[2] === "verify") {
    const report = read("guide-results");
    assert.equal(digest(report), process.env.RESULT_DIGEST);
    const storage = mkdtempSync(directory + "restart-");
    const replay = await combine(context, Object.keys(roots).map(read), isolatedNode(storage), report.isolatedTestnet.timestamp);
    assert.deepEqual(replay, report);
    assert.equal(isolatedNode(storage).getChainInfo().tipHash, report.isolatedTestnet.hash);
    console.log("Restart verified", report.isolatedTestnet.hash);
  } else {
    assert.equal(process.argv[2], "combine");
    const report = await combine(context, Object.keys(roots).map(read));
    const json = JSON.stringify(report, null, 2);
    writeFileSync(directory + "guide-results.json", json + "\n", { flag: "wx" });
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, "## Public guide search\n\nRecomputed both batches. Isolated JGTC block only. No payments or gate changes.\n\n```json\n" + json + "\n```\n");
    appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + digest(report) + "\n");
    console.log(json);
  }
}
