// Public, disposable CI workers only. No operator address or volunteer input.
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TESTNET_GENESIS_HASH } from "../../dist/config/networks.js";
import { pqAddressFromPublicKey } from "../../dist/crypto/pq-signatures.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { startP2PServer } from "../../dist/network/transport.js";
import { answer, check, parseRound, work } from "./batch.mjs";
import { run, testNode } from "./network.mjs";

const { GITHUB_SHA: revision, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt, RUNNER_OS: os,
  GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: temp } = process.env;
check(/^[a-f0-9]{40}$/.test(revision) && /^\d+$/.test(id) && /^\d+$/.test(attempt), "Missing workflow context.");
check((os === "Windows" && process.platform === "win32") || (os === "macOS" && process.platform === "darwin"),
  "Unexpected worker platform.");
const hash = data => createHash("sha256").update(data).digest("hex");
const nonce = hash([revision, id, attempt].join("/")).slice(0, 32);
const round = parseRound(["G1", 3, 0, TESTNET_GENESIS_HASH, nonce].join("."));
const dir = join(temp, "guide-scores");
const file = platform => join(dir, platform + ".json");
const node = testNode();
const calculate = slot => work(round, slot, node.getChainInfo(), node.getCurrentDifficultyBits());
const announce = text => appendFileSync(summary, text + "\n");
console.log = console.warn = console.error = () => {};

if (process.argv[2] === "score") {
  const { slot, values, receipt: { proof, publicKey, signature } } = calculate(os === "Windows" ? 1 : 2);
  const bytes = JSON.stringify({ slot, values, publicKey, proof, signature });
  mkdirSync(dir, { recursive: true });
  writeFileSync(file(os), bytes, { flag: "wx" });
  announce(os + " scored " + values.length + " entries. Signed batch SHA-256 `" + hash(bytes) + "`.");
} else {
  check(process.argv[2] === "review" && os === "Windows", "Windows reviewer required.");
  const jobs = ["Windows", "macOS"].map((platform, i) => {
    check(statSync(file(platform)).size < 48 * 1024, "Oversized batch.");
    const bytes = readFileSync(file(platform), "utf8");
    const { slot, values, publicKey, proof, signature } = JSON.parse(bytes);
    check(slot === i + 1 && values.length === 60 && values.every(Number.isSafeInteger), "Unexpected assignment.");
    announce(platform + " batch SHA-256 `" + hash(bytes) + "`.\n");
    return { slot, values, height: 1, receipt: { minerAddress: pqAddressFromPublicKey(publicKey), publicKey, proof, signature } };
  });
  jobs.push(calculate(3));
  for (const job of jobs) check((await node.broadcastComputeProof(job.receipt)).ok, "Receipt admission failed.");
  const block = await new DesignatedBlockProducer(node).tickNow();
  check(block?.computeProofs.length === 3, "New test block missing.");
  const lines = jobs.map(job => answer(job, block));
  const server = await startP2PServer(node, 0);
  try {
    const { result } = await run({ url: "ws://127.0.0.1:" + server.port, round, lines, timeout: 30_000 });
    check(result.complete && result.scores === 174, "Incomplete guide verification.");
    announce("## Three signed batches verified on Windows\n");
    announce("Windows and macOS each scored 10 guides. This Windows job scored 9. A fresh observer checked all 174 scores in an isolated test block after restart.\n");
    for (const [topic, path] of Object.entries(result.best)) {
      announce("- " + topic + " · [" + path.split("/").at(-1) + "](https://github.com/topnodrog/junctiongenerator/blob/" + result.revision + "/" + path + ")");
    }
    announce("\nProject-controlled hosted jobs. No volunteer, external seed, payment or launch evidence.");
    announce("\nVerified block `" + node.getChainInfo().tipHash + "`.");
  } finally { await server.close(); }
}
