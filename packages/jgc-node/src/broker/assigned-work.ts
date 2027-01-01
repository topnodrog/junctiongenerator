/** Bounded useful-work rehearsal. No consensus rewards or external payments.
 * Each successful transition is an exclusive, fsynced journal entry. Readers
 * replay and validate the whole journal; partial writes fail closed on restart.
 * Competing writers cannot overwrite the same revision. Storage is trusted local
 * operator state, not authenticated consensus evidence.
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pqIsValidPublicKey, pqVerifyHashSignature, PQ_SIZES } from "../crypto/pq-signatures.js";
import { syncDirectory } from "../storage/durable-file.js";

const hash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const VECTOR_PROGRAM = hash("jgc/vector-dot/v1: signed int32 vectors; exact bigint sum; decimal output");
const MAX_TERMS = 4096;
const MAX_EVENTS = 10000;

export interface WorkJob {
  jobId: string;
  network: string;
  epoch: number;
  programDigest: string;
  inputCommitment: string;
  resourceUnits: number;
  left: number[];
  right: number[];
  lease?: { leaseId: string; miner: string; startedAt: number; deadline: number };
  result?: { output: string; commitment: string };
  /** Valueless rehearsal credits, never JGC or an external payment. */
  reservation?: { buyer: string; amount: string; expiresAt: number; status: "reserved" | "paid" | "refunded" };
}
type Event =
  | { kind: "credit"; jobId: string; buyer: string; amount: string }
  | { kind: "create"; jobId: string; network: string; epoch: number; left: number[]; right: number[]; funding?: { buyer: string; amount: string; expiresAt: number }; now?: number; buyerPublicKey?: string; buyerSignature?: string }
  | { kind: "refund"; jobId: string; buyer: string; now: number; buyerPublicKey?: string; buyerSignature?: string; reason?: string }
  | { kind: "lease"; jobId: string; leaseId: string; miner: string; deadline: number; now: number }
  | { kind: "complete"; jobId: string; leaseId: string; miner: string; output: string; commitment: string; now: number; publicKey?: string; signature?: string };

export interface BuyerCancellation {
  jobId: string;
  buyerPublicKey: string;
  buyerSignature: string;
  reason?: string;
}

export interface AuthorizedFundedJobParams {
  network: string;
  epoch: number;
  jobId: string;
  left: number[];
  right: number[];
  buyerPublicKey: string;
  amount: string;
  expiresAt: number;
}

function keyCommitment(prefix: "workkey:" | "buyerkey:", publicKey: string, label: string): string {
  if (!pqIsValidPublicKey(publicKey)) throw new Error(`Invalid ${label} public key`);
  return prefix + createHash("sha3-256").update(Buffer.from(publicKey, "hex")).digest("hex");
}

function verifySignatureHex(publicKey: unknown, digest: Uint8Array, signature: unknown): boolean {
  return typeof publicKey === "string"
    && typeof signature === "string"
    && signature.length === PQ_SIZES.signature * 2
    && /^[0-9a-fA-F]+$/.test(signature)
    && pqVerifyHashSignature(signature, digest, publicKey);
}

/** Full key commitment for work identities; not a payment address. */
export function workMinerIdentity(publicKey: string): string {
  return keyCommitment("workkey:", publicKey, "worker");
}

/** Full key commitment for authorized buyer identities; not a payment address. */
export function workBuyerIdentity(publicKey: string): string {
  return keyCommitment("buyerkey:", publicKey, "buyer");
}

export function workInputCommitment(left: number[], right: number[]): string {
  vectors(left, right);
  return hash(["jgc/vector-input/v1", left, right]);
}

/** Domain-separated buyer authorization digest binding job terms and funding reservation. */
export function workJobAuthorizationHash(params: AuthorizedFundedJobParams): Uint8Array {
  identifier(params.network);
  identifier(params.jobId);
  integer(params.epoch);
  integer(params.expiresAt);
  amount(params.amount);
  const buyer = workBuyerIdentity(params.buyerPublicKey);
  const inputCommitment = workInputCommitment(params.left, params.right);
  return createHash("sha3-256").update(JSON.stringify([
    "jgc/assigned-job-auth/v1",
    params.network,
    params.epoch,
    params.jobId,
    VECTOR_PROGRAM,
    inputCommitment,
    params.left.length,
    buyer,
    params.amount,
    params.expiresAt,
  ])).digest();
}

/** Domain-separated buyer cancellation/refund digest binding network, job, buyer, and reason. */
export function workCancelSignatureHash(
  network: string,
  jobId: string,
  buyer: string,
  reason = "buyer-cancel",
): Uint8Array {
  identifier(network);
  identifier(jobId);
  identifier(buyer);
  if (typeof reason !== "string" || reason.length === 0 || reason.length > 128) {
    throw new Error("Invalid cancellation reason");
  }
  return createHash("sha3-256").update(JSON.stringify([
    "jgc/assigned-job-cancel/v1",
    network,
    jobId,
    buyer,
    reason,
  ])).digest();
}

/** Domain-separated signature digest binds the complete assigned context. */
export function workResultSignatureHash(job: WorkJob, output: string): Uint8Array {
  return createHash("sha3-256").update(JSON.stringify([
    "jgc/assigned-result-signature/v1", workResultCommitment(job, output),
  ])).digest();
}

function identifier(value: string): void {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(value)) throw new Error("Invalid identifier");
}
function integer(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid integer");
}
function vectors(left: number[], right: number[]): void {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length === 0 || left.length > MAX_TERMS || left.length !== right.length) {
    throw new Error("Invalid bounded vectors");
  }
  for (const n of [...left, ...right]) {
    if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647) throw new Error("Expected int32 input");
  }
}
export function executeVectorDot(left: number[], right: number[]): string {
  vectors(left, right);
  return left.reduce((sum, n, i) => sum + BigInt(n) * BigInt(right[i]), 0n).toString();
}

/** Bind the result to every part of the assigned execution context. */
export function workResultCommitment(job: WorkJob, output: string): string {
  if (!job.lease) throw new Error("No lease");
  const context = ["jgc/assigned-result/v1", job.network, job.epoch, job.jobId,
    job.programDigest, job.inputCommitment, job.resourceUnits, job.lease.leaseId,
    job.lease.miner, job.lease.startedAt, job.lease.deadline, output];
  if (job.reservation) context.push("jgc/assigned-funding/v1", job.reservation.buyer,
    job.reservation.amount, job.reservation.expiresAt);
  return hash(context);
}

function amount(value: string): bigint {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,29}$/.test(value)) throw new Error("Invalid credit amount");
  return BigInt(value);
}

function transition(jobs: Map<string, WorkJob>, balances: Map<string, bigint>, credits: Set<string>, event: Event, network: string): void {
  identifier(event.jobId);
  if (event.kind === "credit") {
    identifier(event.buyer);
    const units = amount(event.amount);
    if (credits.has(event.jobId)) throw new Error("Duplicate credit");
    credits.add(event.jobId);
    balances.set(event.buyer, (balances.get(event.buyer) ?? 0n) + units);
    return;
  }
  if (event.kind === "create") {
    if (event.network !== network || jobs.has(event.jobId)) throw new Error("Wrong network or duplicate job");
    integer(event.epoch);
    const inputCommitment = workInputCommitment(event.left, event.right);
    if (event.funding) {
      identifier(event.funding.buyer);
      const units = amount(event.funding.amount);
      integer(event.now!);
      integer(event.funding.expiresAt);
      if (event.funding.expiresAt <= event.now!) throw new Error("Expired reservation");
      if (event.funding.buyer.startsWith("buyerkey:") || event.buyerPublicKey !== undefined || event.buyerSignature !== undefined) {
        if (typeof event.buyerPublicKey !== "string"
            || workBuyerIdentity(event.buyerPublicKey) !== event.funding.buyer
            || !verifySignatureHex(event.buyerPublicKey, workJobAuthorizationHash({
              network: event.network,
              epoch: event.epoch,
              jobId: event.jobId,
              left: event.left,
              right: event.right,
              buyerPublicKey: event.buyerPublicKey,
              amount: event.funding.amount,
              expiresAt: event.funding.expiresAt,
            }), event.buyerSignature)) {
          throw new Error("Invalid buyer authorization signature");
        }
      }
      const available = balances.get(event.funding.buyer) ?? 0n;
      if (available < units) throw new Error("Insufficient buyer credits");
      balances.set(event.funding.buyer, available - units);
    } else if (event.buyerPublicKey !== undefined || event.buyerSignature !== undefined) {
      throw new Error("Buyer authorization requires funded reservation");
    }
    jobs.set(event.jobId, {
      jobId: event.jobId, network, epoch: event.epoch, programDigest: VECTOR_PROGRAM,
      inputCommitment,
      resourceUnits: event.left.length, left: event.left, right: event.right,
      ...(event.funding ? { reservation: { ...event.funding, status: "reserved" as const } } : {}),
    });
    return;
  }
  const job = jobs.get(event.jobId);
  if (!job || job.result) throw new Error("Unknown or completed job");
  integer(event.now);
  if (job.reservation?.status === "refunded") throw new Error("Reservation refunded");
  if (event.kind === "refund") {
    const reservation = job.reservation;
    if (!reservation || event.buyer !== reservation.buyer) throw new Error("Unauthorized refund");
    if (reservation.buyer.startsWith("buyerkey:") || event.buyerPublicKey !== undefined || event.buyerSignature !== undefined) {
      const reason = event.reason ?? "buyer-cancel";
      if (typeof event.buyerPublicKey !== "string"
          || workBuyerIdentity(event.buyerPublicKey) !== reservation.buyer
          || !verifySignatureHex(event.buyerPublicKey, workCancelSignatureHash(network, event.jobId, reservation.buyer, reason), event.buyerSignature)) {
        throw new Error("Invalid buyer cancellation signature");
      }
    }
    if (job.lease && event.now < job.lease.deadline) throw new Error("Lease still active");
    balances.set(reservation.buyer, (balances.get(reservation.buyer) ?? 0n) + amount(reservation.amount));
    reservation.status = "refunded";
    return;
  }
  if (job.reservation && event.now >= job.reservation.expiresAt) throw new Error("Expired reservation");
  identifier(event.miner);
  identifier(event.leaseId);
  if (event.kind === "lease") {
    integer(event.deadline);
    if (event.deadline <= event.now || event.deadline - event.now > 3600) throw new Error("Invalid lease deadline");
    if (job.reservation && (event.deadline > job.reservation.expiresAt || !/^workkey:[0-9a-f]{64}$/.test(event.miner))) {
      throw new Error("Funded lease requires worker key and reservation deadline");
    }
    if (job.lease && event.now < job.lease.deadline) throw new Error("Lease still active");
    if (job.lease?.leaseId === event.leaseId) throw new Error("Reused lease");
    job.lease = { leaseId: event.leaseId, miner: event.miner, startedAt: event.now, deadline: event.deadline };
    return;
  }
  if (event.kind !== "complete") throw new Error("Unknown event");
  if (!job.lease || job.lease.leaseId !== event.leaseId || job.lease.miner !== event.miner || event.now < job.lease.startedAt || event.now >= job.lease.deadline) {
    throw new Error("Invalid or expired lease");
  }
  if (typeof event.output !== "string" || event.output.length > 64 || event.output !== executeVectorDot(job.left, job.right)) {
    throw new Error("Incorrect computation");
  }
  if (event.commitment !== workResultCommitment(job, event.output)) throw new Error("Result context mismatch");
  if (event.miner.startsWith("workkey:") || event.publicKey !== undefined || event.signature !== undefined) {
    if (typeof event.publicKey !== "string"
        || workMinerIdentity(event.publicKey) !== event.miner
        || !verifySignatureHex(event.publicKey, workResultSignatureHash(job, event.output), event.signature)) {
      throw new Error("Invalid worker signature");
    }
  }
  job.result = { output: event.output, commitment: event.commitment };
  if (job.reservation) {
    balances.set(event.miner, (balances.get(event.miner) ?? 0n) + amount(job.reservation.amount));
    job.reservation.status = "paid";
  }
}

export class AssignedWorkJournal {
  constructor(private readonly directory: string, private readonly network: string,
    private readonly clock: () => number = () => Math.floor(Date.now() / 1000)) {
    identifier(network);
    mkdirSync(directory, { recursive: true });
    this.read();
  }

  private read(refundFor?: string) {
    let refund: Extract<Event, { kind: "refund" }> | undefined;
    const files = readdirSync(this.directory).sort();
    if (files.length > MAX_EVENTS) throw new Error("Journal capacity exceeded");
    const jobs = new Map<string, WorkJob>();
    const balances = new Map<string, bigint>();
    const credits = new Set<string>();
    let previous = hash(["jgc/assigned-journal/v1", this.network]);
    for (let i = 0; i < files.length; i++) {
      if (files[i] !== `${String(i).padStart(8, "0")}.json`) throw new Error("Unexpected or missing journal entry");
      const path = join(this.directory, files[i]);
      if (statSync(path).size > 128 * 1024) throw new Error("Oversized journal entry");
      const text = readFileSync(path, "utf8");
      const record = JSON.parse(text) as { previous: string; event: Event; checksum: string };
      if (record.previous !== previous || record.checksum !== hash([previous, record.event])) throw new Error("Corrupt journal");
      transition(jobs, balances, credits, record.event, this.network);
      if (record.event.kind === "refund" && record.event.jobId === refundFor) refund = record.event;
      previous = record.checksum;
    }
    return { jobs, balances, credits, count: files.length, previous, refund };
  }

  private append(event: Extract<Event, { kind: "credit" }>): void;
  private append(event: Exclude<Event, { kind: "credit" }>): WorkJob;
  private append(event: Event): WorkJob | void {
    const state = this.read();
    if (state.count >= MAX_EVENTS) throw new Error("Journal full");
    transition(state.jobs, state.balances, state.credits, event, this.network);
    const record = { previous: state.previous, event, checksum: hash([state.previous, event]) };
    const fd = openSync(join(this.directory, `${String(state.count).padStart(8, "0")}.json`), "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(record));
      fsyncSync(fd);
    } finally { closeSync(fd); }
    syncDirectory(this.directory);
    if (event.kind !== "credit") return structuredClone(state.jobs.get(event.jobId)!);
  }

  /** Trusted operator-only synthetic funding. Never expose this as a deposit API. */
  credit(creditId: string, buyer: string, units: string): void {
    this.append({ kind: "credit", jobId: creditId, buyer, amount: units });
  }

  balance(account: string): bigint {
    identifier(account);
    return this.read().balances.get(account) ?? 0n;
  }

  /** Buyer must be obtained from an authorized local caller, not request JSON. */
  createFunded(jobId: string, epoch: number, left: number[], right: number[], buyer: string, units: string, expiresAt: number): WorkJob {
    return this.append({ kind: "create", jobId, network: this.network, epoch, left, right,
      funding: { buyer, amount: units, expiresAt }, now: this.clock() });
  }

  /** Buyer-signed remote job creation and reservation; buyer identity is key-derived and replayed. */
  createAuthorizedFunded(params: {
    jobId: string;
    epoch: number;
    left: number[];
    right: number[];
    buyerPublicKey: string;
    units: string;
    expiresAt: number;
    buyerSignature: string;
  }): WorkJob {
    const buyer = workBuyerIdentity(params.buyerPublicKey);
    return this.append({
      kind: "create",
      jobId: params.jobId,
      network: this.network,
      epoch: params.epoch,
      left: params.left,
      right: params.right,
      funding: { buyer, amount: params.units, expiresAt: params.expiresAt },
      now: this.clock(),
      buyerPublicKey: params.buyerPublicKey,
      buyerSignature: params.buyerSignature,
    });
  }

  /** Refund before dispatch or after lease timeout. No cancellation of active work. */
  refund(jobId: string, buyer: string): WorkJob {
    return this.append({ kind: "refund", jobId, buyer, now: this.clock() });
  }

  /** Check an interrupted cancellation against the original, reverified refund. */
  hasAuthorizedCancellation(network: string, params: BuyerCancellation): boolean {
    if (network !== this.network) throw new Error("Wrong cancellation network");
    const { refund } = this.read(params.jobId);
    if (!refund) return false;
    if (!refund.buyerSignature || refund.buyerPublicKey !== params.buyerPublicKey
        || refund.buyerSignature !== params.buyerSignature
        || (refund.reason ?? "buyer-cancel") !== (params.reason ?? "buyer-cancel")) {
      throw new Error("Different or unsigned cancellation already recorded");
    }
    return true;
  }

  /** Buyer-signed cancellation/refund before dispatch or after lease expiry. */
  cancelAuthorized(params: BuyerCancellation): WorkJob {
    const buyer = workBuyerIdentity(params.buyerPublicKey);
    return this.append({
      kind: "refund",
      jobId: params.jobId,
      buyer,
      now: this.clock(),
      buyerPublicKey: params.buyerPublicKey,
      buyerSignature: params.buyerSignature,
      ...(params.reason !== undefined ? { reason: params.reason } : {}),
    });
  }

  create(jobId: string, epoch: number, left: number[], right: number[]): WorkJob {
    return this.append({ kind: "create", jobId, network: this.network, epoch, left, right });
  }

  lease(jobId: string, miner: string, durationSeconds: number): WorkJob {
    integer(durationSeconds);
    const now = this.clock();
    return this.append({ kind: "lease", jobId, miner, leaseId: randomBytes(24).toString("hex"), now, deadline: now + durationSeconds });
  }

  /** miner must come from the authenticated caller, never a request body claim.
   * This local API is not yet exposed over RPC or connected to a payout adapter. */
  complete(jobId: string, miner: string, leaseId: string, output: string, commitment: string): WorkJob {
    return this.append({ kind: "complete", jobId, miner, leaseId, output, commitment, now: this.clock() });
  }

  /** Operator-authorized dispatch to a pinned worker key. Not a public lease API. */
  leaseToKey(jobId: string, publicKey: string, durationSeconds: number): WorkJob {
    return this.lease(jobId, workMinerIdentity(publicKey), durationSeconds);
  }

  /** Signature evidence is persisted and checked again on every journal replay. */
  completeSigned(jobId: string, publicKey: string, leaseId: string, output: string, commitment: string, signature: string): WorkJob {
    return this.append({ kind: "complete", jobId, miner: workMinerIdentity(publicKey), publicKey,
      leaseId, output, commitment, signature, now: this.clock() });
  }

  get(jobId: string): WorkJob | undefined {
    return structuredClone(this.read().jobs.get(jobId));
  }

  listJobs(): WorkJob[] {
    return structuredClone([...this.read().jobs.values()]);
  }
}
