import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import {
  AssignedWorkJournal, workBuyerIdentity, workJobAuthorizationHash, workMinerIdentity,
  workResultCommitment, workResultSignatureHash,
} from "../broker/assigned-work.js";
import { createWorkDispatchServer, dispatchAssignment, runAssignedWork, type DispatchTLS } from "../broker/work-dispatch.js";
import { pqGenerateKeyPair, pqSignHash } from "../crypto/pq-signatures.js";
import { TESTNET_NETWORK } from "../config/networks.js";

const hostname = "127.0.0.1";
const network = TESTNET_NETWORK.chainId!;
const keys = pqGenerateKeyPair();
const buyer = pqGenerateKeyPair();
const owner = workBuyerIdentity(buyer.publicKey);
const worker = workMinerIdentity(keys.publicKey);
const now = () => Math.floor(Date.now() / 1000);

// Short-lived test identities only. No installed trust roots or checked-in private keys.
function identity(name: string) {
  const dir = mkdtempSync(join(tmpdir(), "jg-tls-"));
  const git = join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "mingw64", "bin", "openssl.exe");
  const openssl = process.platform === "win32" && existsSync(git) ? git : "openssl";
  try {
    writeFileSync(join(dir, "req.cnf"), [
      "[req]", "prompt = no", "distinguished_name = dn", "x509_extensions = v3",
      "[dn]", "CN = " + name, "[v3]", "subjectAltName = IP:127.0.0.1", "basicConstraints = critical,CA:false",
    ].join("\n") + "\n");
    execFileSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-config", "req.cnf", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: dir, stdio: "ignore", timeout: 15000 });
    return { cert: readFileSync(join(dir, "cert.pem")), key: readFileSync(join(dir, "key.pem")) };
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

let serverTLS: DispatchTLS, clientTLS: DispatchTLS;
beforeAll(() => {
  const dispatcher = identity("dispatcher"), client = identity("worker");
  serverTLS = { ...dispatcher, peerCert: client.cert };
  clientTLS = { ...client, peerCert: dispatcher.cert };
}, 35000);

async function listen(server: Server): Promise<number> {
  server.listen(0, hostname);
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== hostname) throw Error("Expected loopback");
  return address.port;
}

function call(port: number, path = "/v1/assignment", body?: string, tls = clientTLS) {
  return new Promise<{ status: number; text: string; cache?: string }>((resolve, reject) => {
    const req = request({ hostname, port, agent: false, path, cert: tls.cert, key: tls.key, ca: tls.peerCert,
      method: body ? "POST" : "GET", headers: body ? { "content-type": "application/json",
        "content-length": Buffer.byteLength(body) } : {}, signal: AbortSignal.timeout(5000) }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", part => { text += part; });
      res.once("error", reject);
      res.once("end", () => resolve({ status: res.statusCode!, text, cache: res.headers["cache-control"] }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("single-lease HTTPS dispatch", () => {
  let dir: string, server: Server, journal: AssignedWorkJournal, clock: number, port: number;
  const restart = () => new AssignedWorkJournal(dir, network, () => clock);
  const jobId = "guide-weight";
  const job = () => journal.get(jobId)!;
  const permit = () => dispatchAssignment(job(), keys.publicKey);
  const client = () => ({ hostname, port, tls: clientTLS, ...permit(), workerPrivateKey: keys.privateKey });
  const signed = (output: string) => ({ output, signature: pqSignHash(keys.privateKey, workResultSignatureHash(job(), output)) });
  async function close() {
    if (!server?.listening) return;
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "jg-dispatch-"));
    clock = now();
    journal = restart();
    journal.credit("credit", owner, "100");
    const terms = { network, jobId, epoch: 1, left: [4, 2, 0, 3, 1], right: [3, 3, 2, 2, 1],
      amount: "30", expiresAt: clock + 600, buyerPublicKey: buyer.publicKey };
    journal.createAuthorizedFunded({ ...terms, units: terms.amount,
      buyerSignature: pqSignHash(buyer.privateKey, workJobAuthorizationHash(terms)) });
    journal.leaseToKey(jobId, keys.publicKey, 120);
    server = createWorkDispatchServer(journal, permit(), serverTLS);
    port = await listen(server);
  });
  afterEach(async () => { await close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

  it("returns only a matching commitment after the worker submits the correct result", async () => {
    const commitment = workResultCommitment(job(), "25");
    expect(await runAssignedWork(client())).toEqual({ submitted: true, commitment });
    expect(job().result).toEqual({ output: "25", commitment });
  });

  it("reconciles a lost reply after restart without crediting the worker twice", async () => {
    const commitment = workResultCommitment(job(), "25");
    server.prependListener("request", req => {
      if (req.method !== "POST") return;
      const complete = journal.completeSigned.bind(journal);
      journal.completeSigned = (...args) => {
        const saved = complete(...args);
        req.socket.destroy(); // The journal committed, but the worker cannot receive a reply.
        return saved;
      };
    });
    await expect(runAssignedWork(client())).rejects.toThrow();
    await close();
    journal = restart();
    expect(job().result).toEqual({ output: "25", commitment });
    server = createWorkDispatchServer(journal, permit(), serverTLS);
    port = await listen(server);
    expect(await runAssignedWork(client())).toEqual({ submitted: false, commitment });
    const status = await call(port);
    expect(status.cache).toBe("no-store");
    expect(JSON.parse(status.text)).toEqual({ leaseId: permit().leaseId, terms: permit().terms, commitment });
    expect((await call(port, undefined, JSON.stringify(signed("25")))).status).toBe(409);
    expect(journal.balance(owner)).toBe(70n);
    expect(journal.balance(worker)).toBe(30n);
  });

  it("pins the agreed inputs, time window and funding before signing or accepting a retry", async () => {
    const other = job();
    other.reservation!.amount = "1";
    const changed = dispatchAssignment(other, keys.publicKey);
    expect(changed.terms).not.toBe(permit().terms);
    const moved = job();
    moved.lease!.deadline++;
    expect(dispatchAssignment(moved, keys.publicKey).terms).not.toBe(permit().terms);
    expect(dispatchAssignment({ ...job(), inputCommitment: "0".repeat(64) }, keys.publicKey).terms).not.toBe(permit().terms);
    expect(() => createWorkDispatchServer(journal, changed, serverTLS)).toThrow("unavailable");
    await expect(runAssignedWork({ ...client(), ...changed })).rejects.toThrow("Unexpected assignment");
    expect(job().result).toBeUndefined();
    await runAssignedWork(client());
    await expect(runAssignedWork({ ...client(), ...changed })).rejects.toThrow("Invalid receipt");
    expect(restart().balance(worker)).toBe(30n);
  });

  it("admits only one of two concurrent copies of a signed answer", async () => {
    const answer = JSON.stringify(signed("25"));
    const replies = await Promise.all([call(port, undefined, answer), call(port, undefined, answer)]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 409]);
    expect(restart().balance(worker)).toBe(30n);
  });

  it("rejects unauthorized peers, swapped keys and wrong network or lease before submission", async () => {
    await expect(call(port, undefined, undefined, { ...serverTLS, peerCert: clientTLS.peerCert })).rejects.toThrow();
    await expect(runAssignedWork({ ...client(), tls: { ...clientTLS, peerCert: clientTLS.cert } })).rejects.toThrow();
    await expect(runAssignedWork({ ...client(), leaseId: "other" })).rejects.toThrow();
    await expect(runAssignedWork({ ...client(), network: "other" })).rejects.toThrow();
    expect(() => createWorkDispatchServer(journal, { ...permit(), workerPublicKey: buyer.publicKey }, serverTLS)).toThrow();
    await expect(runAssignedWork({ ...client(), workerPrivateKey: buyer.privateKey })).rejects.toThrow();
    expect(job().result).toBeUndefined();
    expect(journal.balance(worker)).toBe(0n);
  });

  it("refuses legacy funding, expired leases and non-testnet permits", () => {
    journal.credit("other-credit", "local-buyer", "10");
    journal.createFunded("local", 1, [4], [1], "local-buyer", "10", clock + 100);
    journal.leaseToKey("local", keys.publicKey, 30);
    const local = dispatchAssignment(journal.get("local")!, keys.publicKey);
    expect(() => createWorkDispatchServer(journal, local, serverTLS)).toThrow("unavailable");
    expect(() => createWorkDispatchServer(journal, { ...permit(), network: "other" }, serverTLS)).toThrow();
    clock -= 300;
    const terms = { network, jobId: "past", epoch: 1, left: [2], right: [3], amount: "10",
      expiresAt: clock + 120, buyerPublicKey: buyer.publicKey };
    journal.createAuthorizedFunded({ ...terms, units: terms.amount,
      buyerSignature: pqSignHash(buyer.privateKey, workJobAuthorizationHash(terms)) });
    journal.leaseToKey("past", keys.publicKey, 15);
    const stale = dispatchAssignment(journal.get("past")!, keys.publicKey);
    expect(() => createWorkDispatchServer(journal, stale, serverTLS)).toThrow("unavailable");
  });

  it("never lists jobs or accepts claimed identities, wrong signed answers, oversized or malformed input", async () => {
    const invalid = await Promise.all([
      call(port, "/v1/assignment?jobId=someone"), call(port, "/v1/credit", "{}"),
      call(port, undefined, "malformed"), call(port, undefined, JSON.stringify(signed("26"))),
      call(port, undefined, JSON.stringify({ ...signed("25"), worker: "self" })),
      call(port, undefined, "x".repeat(8200)),
      call(port, undefined, '{"output":"26",' + JSON.stringify(signed("25")).slice(1)),
    ]);
    expect(invalid.map(r => r.status)).toEqual([404, 404, 400, 400, 400, 413, 400]);
    expect(invalid.every(r => r.text === "")).toBe(true);
    expect(job().result).toBeUndefined();
    expect(journal.balance(worker)).toBe(0n);
  });

  it("invalidates the old endpoint on reassignment, even to the same signing key", async () => {
    const previous = signed("25");
    clock += 121;
    journal.leaseToKey(jobId, keys.publicKey, 120);
    expect((await call(port)).status).toBe(404);
    expect((await call(port, undefined, JSON.stringify(previous))).status).toBe(404);
    expect(journal.balance(worker)).toBe(0n);
  });

  it("bounds the authenticated request rate before reading the journal", async () => {
    for (let i = 0; i < 8; ++i) expect((await call(port, "/no")).status).toBe(404);
    expect((await call(port)).status).toBe(429);
    expect(job().result).toBeUndefined();
  });
});
