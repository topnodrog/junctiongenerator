// Disposable Docker volume with no network or participant input.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TESTNET_GENESIS_HASH as genesis } from "../../dist/config/networks.js";
import { prepareTestnetGenesisReset } from "../../dist/config/testnet-reset.js";
import { DesignatedBlockProducer } from "../../dist/network/designated-producer.js";
import { createRound, work } from "../../scripts/guide-pilot/batch.mjs";
import { testNode } from "../../scripts/guide-pilot/network.mjs";

test("resume after a missing reset marker, then restore the same tip without local files", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "seed-restore-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, COMPOSE_PROJECT_NAME: "restore-" + randomUUID() };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, timeout: 120_000, encoding: "utf8" }).trim();
  const compose = (...args) => run("docker", "compose", "-f", "compose.seed.yml", ...args);
  copyFileSync(new URL("backup.sh", import.meta.url), join(cwd, "backup.sh"));
  writeFileSync(join(cwd, ".env"), "");
  writeFileSync(join(cwd, "compose.seed.yml"), `services:
  node:
    image: node:22.23.2-bookworm-slim
    network_mode: none
    cap_drop: [ALL]
    command: ["sleep", "300"]
    volumes: ["chain:/data"]
    environment:
      JGC_RESET_ID: drill
      JGC_RESET_TO_GENESIS: "${genesis}"
volumes:
  chain:
`);

  const source = join(cwd, "source"), restored = join(cwd, "restored");
  const node = testNode(source);
  const job = work(createRound(2, 0, genesis), 1, node.getChainInfo(), node.getCurrentDifficultyBits());
  assert.ok((await node.broadcastComputeProof(job.receipt)).ok);
  assert.ok(await new DesignatedBlockProducer(node).tickNow());
  const tip = node.getChainInfo();
  assert.equal(tip.tipHeight, 1);
  for (const name of ["participant-identity.json", "observations-test.jsonl", ".reset-old.done", "chainstate.snapshot"]) {
    writeFileSync(join(source, name), "private fixture");
  }
  prepareTestnetGenesisReset(join(cwd, "marker"), genesis, genesis, "drill");

  try {
    compose("up", "-d");
    const id = compose("ps", "-q", "node");
    const status = () => run("docker", "inspect", "--format", "{{.State.Status}}", id);
    // The seed owns its files. Preserve that boundary even on hosts with different user IDs.
    function writeAsSeed(dir) {
      for (const name of readdirSync(dir)) {
        execFileSync("docker", ["exec", "-i", id, "sh", "-ec",
          'umask 077; cat > "$1"; test "$(stat -c %a "$1")" = 600', "sh", "/data/" + name],
          { input: readFileSync(join(dir, name)), timeout: 10_000 });
      }
    }
    writeAsSeed(source);
    assert.throws(() => run("bash", "backup.sh", "incomplete"));
    assert.equal(status(), "running");
    const failed = join(cwd, "incomplete", readdirSync(join(cwd, "incomplete"))[0]);
    assert.ok(!readdirSync(failed).some(f => f === "chain.tar.gz" || f === "SHA256SUMS"));
    writeAsSeed(join(cwd, "marker"));
    run("bash", "backup.sh", "complete");
    assert.equal(status(), "running");
    const dir = join(cwd, "complete", readdirSync(join(cwd, "complete"))[0]);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: dir });
    mkdirSync(restored);
    run("tar", "-xzf", join(dir, "chain.tar.gz"), "-C", restored);
    assert.deepEqual(readdirSync(restored).sort(), [
      `.reset-drill-to-${genesis}.done`, "audits.json", "blocks.dat", "storage-manifest.json",
    ]);
    assert.equal(prepareTestnetGenesisReset(restored, genesis, genesis, "drill"), null);
    const after = testNode(restored).getChainInfo();
    assert.equal(after.tipHeight, tip.tipHeight);
    assert.equal(after.tipHash, tip.tipHash);
  } finally {
    compose("down", "--volumes");
  }
});
