/** One preassigned, buyer-authorized vector job. This module never opens a listener on import. */
import { X509Certificate } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, request, type Server } from "node:https";
import { checkServerIdentity, type TLSSocket } from "node:tls";
import { TESTNET_NETWORK } from "../config/networks.js";
import { PQ_SIZES, pqSignHash } from "../crypto/pq-signatures.js";
import {
  AssignedWorkJournal, executeVectorDot, VECTOR_PROGRAM, workInputCommitment, workMinerIdentity,
  workResultCommitment, workResultSignatureHash, type WorkJob,
} from "./assigned-work.js";

export interface DispatchTLS {
  cert: Buffer;
  key: Buffer;
  /** The one expected, privately exchanged self-signed peer certificate. */
  peerCert: Buffer;
}

export interface Assignment {
  network: string;
  jobId: string;
  leaseId: string;
  workerPublicKey: string;
  terms: string;
}

/** Pin the full signed result context before delivery, using a marker outside the decimal output domain. */
export function dispatchAssignment(job: WorkJob, workerPublicKey: string): Assignment {
  if (!job.lease || job.lease.miner !== workMinerIdentity(workerPublicKey)) throw new Error("Wrong worker");
  return { network: job.network, jobId: job.jobId, leaseId: job.lease.leaseId, workerPublicKey,
    terms: workResultCommitment(job, "dispatch/v1") };
}

const path = "/v1/assignment";
const maxAnswer = 8192;
const maxJob = 128 * 1024;
const now = () => Math.floor(Date.now() / 1000);

function credentials({ cert, key, peerCert }: DispatchTLS) {
  return { cert, key, ca: peerCert, rejectUnauthorized: true, minVersion: "TLSv1.3" as const };
}

function assigned(job: WorkJob | undefined, permit: Assignment): job is WorkJob & Required<Pick<WorkJob, "lease" | "reservation">> {
  return !!job && permit.network === TESTNET_NETWORK.chainId && job.network === permit.network && job.jobId === permit.jobId &&
    job.programDigest === VECTOR_PROGRAM && !!job.reservation && /^buyerkey:[a-f0-9]{64}$/.test(job.reservation.buyer) &&
    !!job.lease && job.lease.leaseId === permit.leaseId && job.lease.miner === workMinerIdentity(permit.workerPublicKey) &&
    workResultCommitment(job, "dispatch/v1") === permit.terms;
}

function active(job: WorkJob): boolean {
  const time = now();
  return !job.result && job.reservation?.status === "reserved" && !!job.lease &&
    job.lease.startedAt <= time && time < job.lease.deadline && job.lease.deadline <= job.reservation.expiresAt;
}

async function json(message: IncomingMessage, maximum: number): Promise<unknown> {
  const size = Number(message.headers["content-length"]);
  if (message.headers["content-type"] !== "application/json" || message.headers["content-encoding"] ||
      !Number.isSafeInteger(size) || size < 1 || size > maximum) throw new Error("Invalid message");
  const parts: Buffer[] = [];
  let used = 0;
  for await (const part of message) {
    used += part.length;
    if (used > size) throw new Error("Oversized message");
    parts.push(part);
  }
  if (used !== size || !message.complete) throw new Error("Incomplete message");
  const raw = Buffer.concat(parts).toString("utf8");
  try {
    const parsed: unknown = JSON.parse(raw);
    if (JSON.stringify(parsed) === raw) return parsed;
  } catch { /* Never include rejected inputs in an error. */ }
  throw new Error("Invalid message");
}

function send(res: ServerResponse, status: number, value?: unknown): void {
  const body = value === undefined ? "" : JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store", Connection: "close" });
  res.end(body);
}

/** Returns an unbound TLS server. Only the operator can create, fund or reassign a lease. */
export function createWorkDispatchServer(journal: AssignedWorkJournal, assignment: Assignment, tls: DispatchTLS): Server {
  const permit = { ...assignment };
  const fingerprint = new X509Certificate(tls.peerCert).fingerprint256;
  const initial = journal.get(permit.jobId);
  if (!assigned(initial, permit) || (!initial.result && !active(initial))) throw new Error("Assignment unavailable");
  // One certificate and one permit per endpoint. No unbounded address-indexed counters.
  const requests: number[] = [];
  const server = createServer({
    ...credentials(tls), requestCert: true, handshakeTimeout: 5000, maxHeaderSize: 4096,
    headersTimeout: 5000, requestTimeout: 10000, connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    const socket = req.socket as TLSSocket;
    if (!socket.authorized || socket.getPeerCertificate()?.fingerprint256 !== fingerprint) return send(res, 403);
    const time = performance.now();
    while (requests.length && requests[0] <= time - 10000) requests.shift();
    if (requests.length >= 8) return send(res, 429);
    requests.push(time);
    if (req.url !== path || (req.method !== "GET" && req.method !== "POST")) return send(res, 404);
    if (req.headers["transfer-encoding"] || req.headers["content-encoding"]) return send(res, 400);
    const get = req.method === "GET";
    if (get && Number(req.headers["content-length"] ?? 0) !== 0) return send(res, 400);
    if (!get && Number(req.headers["content-length"]) > maxAnswer) return send(res, 413);
    try {
      const job = journal.get(permit.jobId);
      if (!assigned(job, permit)) return send(res, 404);
      if (job.result) {
        if (!get) return send(res, 409);
        return send(res, 200, { leaseId: permit.leaseId, terms: permit.terms, commitment: job.result.commitment });
      }
      if (!active(job)) return send(res, 410);
      if (get) return send(res, 200, job);
      const body = await json(req, maxAnswer) as { output: string; signature: string };
      const { output, signature } = body;
      if (Object.keys(body).length !== 2 || typeof output !== "string" || !/^-?\d{1,64}$/.test(output) ||
          typeof signature !== "string" || signature.length !== PQ_SIZES.signature * 2) return send(res, 400);
      const commitment = workResultCommitment(job, output);
      journal.completeSigned(permit.jobId, permit.workerPublicKey, permit.leaseId, output, commitment, signature);
      return send(res, 200, { leaseId: permit.leaseId, commitment });
    } catch { return send(res, 400); }
  });
  server.maxConnections = 8;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(10000, socket => socket.destroy());
  return server;
}

export interface DispatchWorker extends Assignment {
  hostname: string;
  port: number;
  tls: DispatchTLS;
  workerPrivateKey: string;
}

async function exchange(worker: DispatchWorker, answer?: string): Promise<unknown> {
  const fingerprint = new X509Certificate(worker.tls.peerCert).fingerprint256;
  const signal = AbortSignal.timeout(15000);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request({
      ...credentials(worker.tls), hostname: worker.hostname, port: worker.port, path, agent: false, signal,
      method: answer ? "POST" : "GET",
      headers: answer ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(answer) } : {},
      checkServerIdentity: (host, cert) => checkServerIdentity(host, cert) ??
        (cert.fingerprint256 === fingerprint ? undefined : new Error("Unexpected dispatcher")),
    }, resolve);
    req.on("error", () => reject(new Error("Dispatch connection failed")));
    req.end(answer);
  });
  try {
    if (response.statusCode !== 200) throw new Error("Assignment unavailable");
    return await json(response, answer ? 1024 : maxJob);
  } finally { response.destroy(); }
}

/** A retry after a lost acknowledgement checks durable state before signing anything. */
export async function runAssignedWork(worker: DispatchWorker): Promise<{ submitted: boolean; commitment: string }> {
  if (worker.network !== TESTNET_NETWORK.chainId) throw new Error("Expected an isolated testnet job");
  const reply = await exchange(worker) as WorkJob | { leaseId: string; terms: string; commitment: string };
  if (!reply || typeof reply !== "object") throw new Error("Invalid assignment");
  if ("commitment" in reply) {
    if (reply.leaseId !== worker.leaseId || reply.terms !== worker.terms || typeof reply.commitment !== "string" ||
        !/^[a-f0-9]{64}$/.test(reply.commitment)) throw new Error("Invalid receipt");
    return { submitted: false, commitment: reply.commitment };
  }
  if (!assigned(reply, worker) || !active(reply) || reply.resourceUnits !== reply.left.length ||
      workInputCommitment(reply.left, reply.right) !== reply.inputCommitment) throw new Error("Unexpected assignment");
  const output = executeVectorDot(reply.left, reply.right);
  const commitment = workResultCommitment(reply, output);
  const signature = pqSignHash(worker.workerPrivateKey, workResultSignatureHash(reply, output));
  const result = await exchange(worker, JSON.stringify({ output, signature })) as { leaseId: string; commitment: string };
  if (result.leaseId !== worker.leaseId || result.commitment !== commitment) throw new Error("Unconfirmed result");
  return { submitted: true, commitment };
}
