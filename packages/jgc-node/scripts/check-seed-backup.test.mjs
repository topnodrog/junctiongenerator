// Test the actual backup script against a fresh, networkless Compose volume.
// A single synthetic JGTC block checks recovery. This cannot close a launch gate.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createNetworkGenesis, TESTNET_NETWORK } from "../dist/config/networks.js";
import { quantumAddressFromPublicKey, quantumGenerateKeyPair, setQuantumVerifierMode } from "../dist/crypto/pq.js";
import { TestnetParticipant } from "../dist/miner/testnet-participant.js";
import { DesignatedBlockProducer } from "../dist/network/designated-producer.js";
import { JGCNode } from "../dist/network/node.js";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "jgc-restore-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ["backup.sh", "seed-config.sh", "verify.sh", "env.example"]) {
    copyFileSync(new URL("../deploy/selfhosted/" + file, import.meta.url), join(dir, file));
  }
  return dir;
}

test("only literal seed settings are accepted, with no private values in errors", t => {
  const cwd = fixture(t);
  const sample = readFileSync(join(cwd, "env.example"), "utf8");
  function parse(data) {
    writeFileSync(join(cwd, ".env"), data);
    const p = spawnSync("bash", ["-euc", "source ./seed-config.sh"], { cwd, encoding: "utf8" });
    assert.ifError(p.error);
    assert.doesNotMatch(p.stderr + p.stdout, /example\.test|private-marker/);
    return p.status;
  }
  assert.equal(parse(sample), 0);
  assert.equal(parse(sample.replace(/^JGC_SEEDS=.*/m, "JGC_SEEDS=")), 0);
  for (const value of ["ws://private-marker.test", "wss://a.test,,wss://b.test", "wss://u:p@a.test",
    "wss://a.test/?private-marker", "$(echo private-marker)"]) {
    assert.equal(parse(sample.replace(/^JGC_SEEDS=.*/m, () => "JGC_SEEDS=" + value)), 2);
  }
  assert.equal(parse(sample + "\nJGC_PRODUCE=true\n"), 2);
  assert.equal(parse(sample + "\nJGC_RESET_ID=private-marker\n"), 2);
});

test("edge checks reject exposed routes and failed requests without printing the address", t => {
  const cwd = fixture(t);
  copyFileSync(join(cwd, "env.example"), join(cwd, ".env"));
  const check = `
    node() { return 0; }
    openssl() { return 0; }
    timeout() { return 0; }
    curl() {
      echo private-marker >&2
      case "$*" in
        *"Upgrade: websocket"*) printf 101; return 28 ;;
        *"Origin:"*) if [[ $mode == offline ]]; then return 6; fi; printf 403 ;;
        */balance) if [[ $mode == exposed ]]; then printf 200; else printf 404; fi ;;
        *http://*) if [[ $mode == accepted ]]; then printf 127.0.0.1; return 28; fi; return 7 ;;
        *) printf 404 ;;
      esac
    }
    source ./verify.sh
  `;
  for (const mode of ["normal", "exposed", "offline", "accepted"]) {
    const p = spawnSync("bash", ["-c", check], { cwd, env: { ...process.env, mode }, encoding: "utf8" });
    assert.ifError(p.error);
    assert.equal(p.status, mode === "normal" ? 0 : 1, mode);
    assert.doesNotMatch(p.stderr + p.stdout, /example\.test|private-marker/);
  }
});

test("backup resumes the exact container on failure and restores only chain files at the same tip", async t => {
  const cwd = fixture(t);
  const env = { ...process.env, COMPOSE_PROJECT_NAME: "restore-" + crypto.randomUUID() };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 120000 }).trim();
  const compose = (...args) => run("docker", "compose", "-f", "compose.seed.yml", ...args);
  copyFileSync(join(cwd, "env.example"), join(cwd, ".env"));
  writeFileSync(join(cwd, "compose.seed.yml"), `services:
  node:
    image: node:22.23.2-bookworm-slim
    network_mode: none
    command: ["sleep", "300"]
    volumes: ["chain:/data"]
volumes:
  chain:
`);
  const open = dataDir => new JGCNode({ ...TESTNET_NETWORK, dataDir, requireNetworkIdentity: true,
    listenPort: 0, rpcPort: 0, maxPeers: 2, enableBroker: false, junctionGeneratorMode: false,
  }, createNetworkGenesis(TESTNET_NETWORK));
  setQuantumVerifierMode("simnet");
  const source = open(join(cwd, "source"));
  const key = quantumGenerateKeyPair();
  await new TestnetParticipant(source, { ...key, address: quantumAddressFromPublicKey(key.publicKey) }).tick();
  assert.ok(await new DesignatedBlockProducer(source).tickNow());
  const { tipHash, tipHeight } = source.getChainInfo();
  assert.equal(tipHeight, 1);
  writeFileSync(join(cwd, "source", "participant-identity.json"), "must stay private");

  try {
    compose("up", "-d");
    const id = compose("ps", "-q", "node");
    const running = () => assert.equal(run("docker", "inspect", "-f", "{{.State.Status}}", id), "running");
    assert.throws(() => run("bash", "backup.sh", "empty"));
    running();
    run("docker", "cp", "source/.", id + ":/data");
    run("bash", "backup.sh", "backups");
    running();
    const [folder] = readdirSync(join(cwd, "backups"));
    const dir = join(cwd, "backups", folder);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: dir });
    const out = join(cwd, "restored");
    mkdirSync(out);
    run("tar", "-xzf", join(dir, "chain.tar.gz"), "-C", out);
    assert.deepEqual(readdirSync(out).sort(), ["audits.json", "blocks.dat", "storage-manifest.json"]);
    const recovered = open(out).getChainInfo();
    assert.equal(recovered.tipHeight, tipHeight);
    assert.equal(recovered.tipHash, tipHash);
  } finally {
    compose("down", "--volumes");
  }
});
