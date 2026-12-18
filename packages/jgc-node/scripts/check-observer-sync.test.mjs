// A single-host transport rehearsal. OpenSSL creates a throwaway local trust
// root. No shared seed, wallet, public port or disabled certificate checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createServer } from "node:tls";
import { TESTNET_NETWORK, createNetworkGenesis } from "../dist/config/networks.js";
import { quantumAddressFromPublicKey, quantumGenerateKeyPair, setQuantumVerifierMode } from "../dist/crypto/pq.js";
import { TestnetParticipant } from "../dist/miner/testnet-participant.js";
import { DesignatedBlockProducer } from "../dist/network/designated-producer.js";
import { JGCNode } from "../dist/network/node.js";
import { startP2PServer } from "../dist/network/transport.js";
import { checkObserver } from "./check-observer-sync.mjs";

test("isolated WSS sync, offline restart and reconnect to a signed test block", { timeout: 60_000 }, async t => {
  setQuantumVerifierMode("simnet");
  const seed = new JGCNode({ ...TESTNET_NETWORK, listenPort: 0, rpcPort: 0, maxPeers: 4,
    requireNetworkIdentity: true, enableBroker: false, junctionGeneratorMode: false }, createNetworkGenesis(TESTNET_NETWORK));
  const key = quantumGenerateKeyPair();
  const participant = new TestnetParticipant(seed, { ...key, address: quantumAddressFromPublicKey(key.publicKey) });
  await participant.tick();
  assert.ok(await new DesignatedBlockProducer(seed).tickNow());
  const { tipHeight, tipHash } = seed.getChainInfo();
  assert.equal(tipHeight, 1);
  const peer = await startP2PServer(seed, 0, "127.0.0.1");
  t.after(() => peer.close());

  const dir = mkdtempSync(join(tmpdir(), "jgtc-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, "cert.pem"), privateKey = join(dir, "key.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", privateKey, "-out", cert], { stdio: "ignore", windowsHide: true });
  let connections = 0;
  const tls = createServer({ key: readFileSync(privateKey), cert: readFileSync(cert) }, socket => {
    connections++;
    const upstream = connect(peer.port, "127.0.0.1");
    socket.on("error", () => upstream.destroy()).on("close", () => upstream.destroy());
    upstream.on("error", () => socket.destroy()).on("close", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  tls.listen(0, "127.0.0.1");
  await once(tls, "listening");
  t.after(() => tls.close());
  const url = "wss://127.0.0.1:" + tls.address().port;
  process.env.NODE_EXTRA_CA_CERTS = cert;
  await assert.rejects(checkObserver(url, tipHeight, "1".repeat(64), t.signal), /checkpoint mismatch/);
  connections = 0;
  await checkObserver(url, tipHeight, tipHash, t.signal);
  assert.equal(connections, 2, "only the fresh and reconnect phases may contact the seed");
});
