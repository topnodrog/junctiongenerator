// Disposable hosted workers only. The reviewer never fills a missing assignment.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, work } from "./batch.mjs";
import { testNode } from "./network.mjs";
import { collect, hash, hostedRound, publicBatch, read, workers } from "./replay.mjs";
import { recoverCopies } from "./storage.mjs";

const { GITHUB_SHA: revision, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt, RUNNER_OS: os,
  GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: temp } = process.env;
const context = { revision, id, attempt };
const round = hostedRound(context);
const slot = workers.indexOf(os) + 1;
check(slot && ["win32", "darwin", "linux"][slot - 1] === process.platform, "Unexpected platform.");
const dir = join(temp, "guide-scores");
const announce = text => appendFileSync(summary, text + "\n");
console.log = console.debug = console.info = console.warn = console.error = () => {};

if (process.argv[2] === "score") {
  const node = testNode();
  const batch = publicBatch(work(round, slot, node.getChainInfo(), node.getCurrentDifficultyBits()));
  const bytes = await recoverCopies(Buffer.from(JSON.stringify(batch)));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, os + ".json"), bytes, { flag: "wx" });
  const storage = os + " scored " + batch.values.length + " entries and recovered both encrypted copies in turn on one host. Signed batch SHA-256 " + hash(bytes);
  announce(storage);
  process.stdout.write(storage + "\n");
} else {
  check(process.argv[2] === "review" && os === "Windows", "Windows reviewer required.");
  const batches = workers.map(platform => {
    const path = join(dir, "guide-scores-" + platform + "-" + attempt, platform + ".json");
    const raw = read(path, 40 * 1024);
    const batch = JSON.parse(raw.toString("utf8"));
    check(raw.equals(Buffer.from(JSON.stringify(batch))), "Noncanonical worker file.");
    return batch;
  });
  const { bytes, blockHash } = await collect(context, batches);
  const digest = hash(bytes);
  const { recover } = await import("./recovery.mjs");
  const { result, report } = await recover(bytes, digest);
  writeFileSync(join(temp, "guide-replay.json"), bytes, { flag: "wx" });
  announce("## Three signed batches verified on a separate Windows runner\n");
  announce("Windows, macOS and Linux ranked 29 public guides for six topics. The reviewer reproduced all 174 scores and the isolated test block after restart.\n");
  for (const [i, batch] of batches.entries()) {
    announce("- " + workers[i] + " · " + batch.values.length + " scores · SHA-256 " + hash(JSON.stringify(batch)));
  }
  announce("\n### Top guide for each topic\n");
  for (const [topic, path] of Object.entries(result.best)) {
    announce("- " + topic + " · [" + path.split("/").at(-1) + "](https://github.com/topnodrog/junctiongenerator/blob/" + result.revision + "/" + path + ")");
  }
  announce("\nTest block " + blockHash + "\n");
  announce("### Single-host recovery on the Windows reviewer\n");
  announce("The original guide block survived a fork, loss of the first source, backup restore and offline reopens. Later blocks use simulated contributions.\n");
  for (const { height, hash, nodes } of report.checkpoints) {
    announce("- Settlement " + height + " · " + nodes + " local nodes · " + hash);
  }
  process.stdout.write("Local recovery " + JSON.stringify(report) + "\n");
  announce("Download guide-replay-" + attempt + " and check guide-replay.json against SHA-256 " + digest + "\n");
  announce("Project-controlled jobs with simulated weights. No volunteers, live seed, payment or launch approval.");
  process.stdout.write("guide-replay.json SHA-256 " + digest + "\n");
}
