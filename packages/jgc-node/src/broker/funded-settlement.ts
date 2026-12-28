/**
 * Consensus-anchored funded useful-work settlement coordinator.
 *
 * Binds verified work completions in AssignedWorkJournal to real JGC UTXO
 * settlement transactions on a JGCNode and tracks confirmation, restart,
 * cancellation, and chain reorganization (reorg) transitions in an fsynced,
 * checksum-linked journal.
 */
import { createHash } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashBlockHeader } from "../consensus/block.js";
import { txid } from "../consensus/utxo.js";
import type { Block, Hash256, Transaction } from "../types/index.js";
import { AssignedWorkJournal, type WorkJob } from "./assigned-work.js";

const MAX_EVENTS = 10_000;
const hash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export type SettlementStatus =
  | "submitted"
  | "confirmed"
  | "pending_reconfirm"
  | "orphaned_invalid"
  | "cancelled_refunded";

export interface FundedSettlementRecord {
  jobId: string;
  network: string;
  status: SettlementStatus;
  txid?: Hash256;
  resultCommitment?: string;
  workerScriptPubKey?: string;
  minPayoutSatoshis?: string;
  anchorScript?: string;
  inputs?: string[];
  confirmedBlockHash?: Hash256;
  confirmedHeight?: number;
  reorgCount: number;
  lastOrphanedBlockHash?: Hash256;
  lastOrphanedHeight?: number;
  cancellationReason?: string;
}

export interface SettlementChainView {
  getChainInfo(): { tipHeight: number; tipHash: Hash256 };
  getBlockAtHeight(height: number): Block | null;
  getMempool(): Transaction[];
  submitTransaction(tx: Transaction): { ok: boolean; error?: string };
}

type SettlementEvent =
  | {
      kind: "submit";
      jobId: string;
      txid: Hash256;
      resultCommitment: string;
      workerScriptPubKey: string;
      minPayoutSatoshis: string;
      anchorScript: string;
      inputs: string[];
    }
  | {
      kind: "confirm";
      jobId: string;
      txid: Hash256;
      blockHash: Hash256;
      blockHeight: number;
    }
  | {
      kind: "reorg_pending";
      jobId: string;
      txid: Hash256;
      orphanedBlockHash: Hash256;
      orphanedHeight: number;
    }
  | {
      kind: "orphan_invalid";
      jobId: string;
      txid: Hash256;
      previousBlockHash?: Hash256;
    }
  | { kind: "conflict_cleared"; jobId: string; txid: Hash256 }
  | {
      kind: "cancel";
      jobId: string;
      reason: string;
    };

/** Build the OP_RETURN commitment output script binding a tx to one job and result. */
export function buildJobSettlementAnchorScript(
  network: string,
  jobId: string,
  resultCommitment: string,
): string {
  if (!/^[0-9a-f]{64}$/i.test(resultCommitment)) {
    throw new Error("resultCommitment must be a 32-byte hex digest");
  }
  const digest = createHash("sha3-256")
    .update(JSON.stringify(["jgc/job-settlement-anchor/v1", network, jobId, resultCommitment.toLowerCase()]))
    .digest("hex");
  return `6a${digest}`;
}

/** Verify a settlement transaction pays at least `minPayoutSatoshis` to `workerScriptPubKey`
 *  and carries the deterministic OP_RETURN anchor for the completed job. */
export function verifyJobSettlementTransaction(
  job: WorkJob,
  workerScriptPubKey: string,
  minPayoutSatoshis: bigint,
  tx: Transaction,
): { ok: true; anchorScript: string } | { ok: false; error: string } {
  if (!job.result) return { ok: false, error: "job has no verified result" };
  if (job.reservation?.status !== "paid") return { ok: false, error: "job reservation is not paid" };
  if (minPayoutSatoshis <= 0n) return { ok: false, error: "minPayoutSatoshis must be positive" };
  if (!/^[0-9a-f]+$/i.test(workerScriptPubKey) || workerScriptPubKey.length % 2 !== 0) {
    return { ok: false, error: "workerScriptPubKey must be valid hex" };
  }
  if (tx.inputs.length === 0) return { ok: false, error: "settlement tx must spend buyer/escrow inputs" };

  const anchorScript = buildJobSettlementAnchorScript(job.network, job.jobId, job.result.commitment);
  const hasWorkerPayout = tx.outputs.some(
    (output) => output.scriptPubKey.toLowerCase() === workerScriptPubKey.toLowerCase() && output.value >= minPayoutSatoshis,
  );
  if (!hasWorkerPayout) {
    return { ok: false, error: "settlement tx does not pay the expected amount to workerScriptPubKey" };
  }

  const hasAnchor = tx.outputs.some(
    (output) => output.value === 0n && output.scriptPubKey.toLowerCase() === anchorScript,
  );
  if (!hasAnchor) {
    return { ok: false, error: "settlement tx is missing the job result OP_RETURN anchor" };
  }

  return { ok: true, anchorScript };
}

function transition(records: Map<string, FundedSettlementRecord>, event: SettlementEvent, network: string): void {
  const existing = records.get(event.jobId);

  if (event.kind === "submit") {
    if (existing) throw new Error(`Settlement record already exists for job ${event.jobId}`);
    if (!/^[0-9a-f]{64}$/i.test(event.txid)) throw new Error("Invalid settlement txid");
    records.set(event.jobId, {
      jobId: event.jobId,
      network,
      status: "submitted",
      txid: event.txid.toLowerCase(),
      resultCommitment: event.resultCommitment,
      workerScriptPubKey: event.workerScriptPubKey.toLowerCase(),
      minPayoutSatoshis: event.minPayoutSatoshis,
      anchorScript: event.anchorScript,
      inputs: [...event.inputs],
      reorgCount: 0,
    });
    return;
  }

  if (event.kind === "cancel") {
    if (existing) throw new Error(`Cannot cancel job ${event.jobId} after settlement tracking started`);
    records.set(event.jobId, {
      jobId: event.jobId,
      network,
      status: "cancelled_refunded",
      reorgCount: 0,
      cancellationReason: event.reason,
    });
    return;
  }

  if (!existing || !existing.txid) throw new Error(`Unknown settlement job ${event.jobId}`);
  if (existing.status === "cancelled_refunded") throw new Error(`Job ${event.jobId} is cancelled`);
  if (existing.txid !== event.txid.toLowerCase()) throw new Error(`Settlement txid mismatch for ${event.jobId}`);

  if (event.kind === "conflict_cleared") {
    if (existing.status !== "orphaned_invalid") throw new Error("No settlement conflict to clear");
    existing.status = existing.reorgCount ? "pending_reconfirm" : "submitted";
    return;
  }

  if (event.kind === "confirm") {
    if (existing.status === "confirmed" && existing.confirmedBlockHash !== event.blockHash) {
      existing.lastOrphanedBlockHash = existing.confirmedBlockHash;
      existing.lastOrphanedHeight = existing.confirmedHeight;
      existing.reorgCount += 1;
    }
    existing.status = "confirmed";
    existing.confirmedBlockHash = event.blockHash;
    existing.confirmedHeight = event.blockHeight;
    return;
  }

  if (event.kind === "reorg_pending") {
    if (existing.status !== "confirmed") throw new Error("reorg_pending requires prior confirmed state");
    existing.lastOrphanedBlockHash = event.orphanedBlockHash;
    existing.lastOrphanedHeight = event.orphanedHeight;
    existing.confirmedBlockHash = undefined;
    existing.confirmedHeight = undefined;
    existing.reorgCount += 1;
    existing.status = "pending_reconfirm";
    return;
  }

  if (event.kind === "orphan_invalid") {
    if (existing.status === "confirmed") {
      existing.lastOrphanedBlockHash = existing.confirmedBlockHash;
      existing.lastOrphanedHeight = existing.confirmedHeight;
      existing.confirmedBlockHash = undefined;
      existing.confirmedHeight = undefined;
      existing.reorgCount += 1;
    } else if (existing.status === "pending_reconfirm" && event.previousBlockHash) {
      existing.lastOrphanedBlockHash = event.previousBlockHash;
    }
    existing.status = "orphaned_invalid";
    return;
  }
}

export class FundedSettlementLedger {
  constructor(
    private readonly directory: string,
    private readonly network: string,
    private readonly workJournal: AssignedWorkJournal,
  ) {
    if (typeof network !== "string" || network.length === 0) throw new Error("Invalid network");
    mkdirSync(directory, { recursive: true });
    this.read();
  }

  private read(): { records: Map<string, FundedSettlementRecord>; count: number; previous: string } {
    const files = readdirSync(this.directory).sort();
    if (files.length > MAX_EVENTS) throw new Error("Settlement journal capacity exceeded");
    const records = new Map<string, FundedSettlementRecord>();
    let previous = hash(["jgc/funded-settlement-journal/v1", this.network]);
    for (let i = 0; i < files.length; i++) {
      if (files[i] !== `${String(i).padStart(8, "0")}.json`) {
        throw new Error("Unexpected or missing settlement journal entry");
      }
      const path = join(this.directory, files[i]!);
      if (statSync(path).size > 128 * 1024) throw new Error("Oversized settlement journal entry");
      const record = JSON.parse(readFileSync(path, "utf8")) as {
        previous: string;
        event: SettlementEvent;
        checksum: string;
      };
      if (record.previous !== previous || record.checksum !== hash([previous, record.event])) {
        throw new Error("Corrupt settlement journal");
      }
      transition(records, record.event, this.network);
      previous = record.checksum;
    }
    return { records, count: files.length, previous };
  }

  private append(event: SettlementEvent): FundedSettlementRecord {
    const state = this.read();
    if (state.count >= MAX_EVENTS) throw new Error("Settlement journal full");
    transition(state.records, event, this.network);
    const entry = { previous: state.previous, event, checksum: hash([state.previous, event]) };
    const fd = openSync(join(this.directory, `${String(state.count).padStart(8, "0")}.json`), "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(entry));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return structuredClone(state.records.get(event.jobId)!);
  }

  /**
   * Verify work completion + settlement transaction terms, submit the transaction
   * to the node (or adopt an already-submitted/confirmed copy after a crash),
   * and persist the durable settlement record.
   */
  submitSettlement(params: {
    jobId: string;
    workerScriptPubKey: string;
    minPayoutSatoshis: bigint;
    tx: Transaction;
    node: SettlementChainView;
  }): FundedSettlementRecord {
    const job = this.workJournal.get(params.jobId);
    if (!job) throw new Error(`Unknown job ${params.jobId}`);
    if (job.network !== this.network) throw new Error(`Job ${params.jobId} belongs to network ${job.network}`);
    if (this.read().records.has(params.jobId)) {
      throw new Error(`Settlement record already exists for job ${params.jobId}`);
    }

    const verified = verifyJobSettlementTransaction(
      job,
      params.workerScriptPubKey,
      params.minPayoutSatoshis,
      params.tx,
    );
    if (!verified.ok) throw new Error(verified.error);

    const id = txid(params.tx);
    const inMempool = params.node.getMempool().some((m) => txid(m) === id);
    const confirmed = this.scanChain(params.node, [{ txid: id }]).hits.has(id);
    if (!inMempool && !confirmed) {
      const submitted = params.node.submitTransaction(params.tx);
      if (!submitted.ok) throw new Error(`Consensus node rejected settlement tx: ${submitted.error ?? "unknown"}`);
    }

    this.append({
      kind: "submit",
      jobId: params.jobId,
      txid: id,
      resultCommitment: job.result!.commitment,
      workerScriptPubKey: params.workerScriptPubKey.toLowerCase(),
      minPayoutSatoshis: params.minPayoutSatoshis.toString(),
      anchorScript: verified.anchorScript,
      inputs: params.tx.inputs.map((i) => `${i.prevOut.txid}:${i.prevOut.vout}`),
    });

    this.reconcile(params.node);
    return this.get(params.jobId)!;
  }

  /** Cancel/refund a funded job via buyer signature and record terminal cancellation. */
  cancelAuthorizedJob(params: {
    jobId: string;
    buyerPublicKey: string;
    buyerSignature: string;
    reason?: string;
  }): FundedSettlementRecord {
    if (this.read().records.has(params.jobId)) {
      throw new Error(`Cannot cancel job ${params.jobId} after settlement tracking started`);
    }
    this.workJournal.cancelAuthorized(params);
    return this.append({
      kind: "cancel",
      jobId: params.jobId,
      reason: params.reason ?? "buyer-cancel",
    });
  }

  /** A restart or eviction can empty the mempool. Only the active chain proves a conflict. */
  reconcile(node: SettlementChainView): FundedSettlementRecord[] {
    const { records } = this.read();
    const { hits, spent } = this.scanChain(node, records.values());

    for (const rec of records.values()) {
      if (rec.status === "cancelled_refunded" || !rec.txid) continue;
      const hit = hits.get(rec.txid);
      if (hit) {
        if (rec.status !== "confirmed" || rec.confirmedBlockHash !== hit.blockHash || rec.confirmedHeight !== hit.blockHeight) {
          this.append({
            kind: "confirm",
            jobId: rec.jobId,
            txid: rec.txid,
            blockHash: hit.blockHash,
            blockHeight: hit.blockHeight,
          });
        }
        continue;
      }

      if (rec.inputs?.some(input => spent.has(input))) {
        if (rec.status === "orphaned_invalid") continue;
        this.append({
          kind: "orphan_invalid",
          jobId: rec.jobId,
          txid: rec.txid,
          previousBlockHash: rec.confirmedBlockHash ?? rec.lastOrphanedBlockHash,
        });
      } else if (rec.status === "confirmed") {
        this.append({
          kind: "reorg_pending",
          jobId: rec.jobId,
          txid: rec.txid,
          orphanedBlockHash: rec.confirmedBlockHash!,
          orphanedHeight: rec.confirmedHeight!,
        });
      } else if (rec.status === "orphaned_invalid") {
        this.append({ kind: "conflict_cleared", jobId: rec.jobId, txid: rec.txid });
      }
    }

    return this.list();
  }

  get(jobId: string): FundedSettlementRecord | undefined {
    return structuredClone(this.read().records.get(jobId));
  }

  list(): FundedSettlementRecord[] {
    return structuredClone([...this.read().records.values()]);
  }

  /** Retain only journal matches. Finish the scan before changing any record. */
  private scanChain(node: SettlementChainView, records: Iterable<Pick<FundedSettlementRecord, "txid" | "inputs">>) {
    const targets = new Set<Hash256>();
    const hits = new Map<Hash256, { blockHash: Hash256; blockHeight: number }>();
    const inputs = new Set<string>();
    const spent = new Set<string>();
    for (const rec of records) {
      if (rec.txid) targets.add(rec.txid);
      for (const input of rec.inputs ?? []) inputs.add(input);
    }
    if (!targets.size) return { hits, spent };
    const { tipHeight, tipHash } = node.getChainInfo();
    if (!Number.isSafeInteger(tipHeight) || tipHeight < 0) throw new Error("Invalid chain height");
    let expected = tipHash;
    for (let h = tipHeight; h >= 0; h--) {
      const block = node.getBlockAtHeight(h);
      if (!block || block.header.height !== h || hashBlockHeader(block.header) !== expected) {
        throw new Error("Incomplete active chain");
      }
      if (h === 0) break;
      for (const tx of block.transactions) {
        const id = txid(tx);
        if (targets.has(id)) hits.set(id, { blockHash: expected, blockHeight: h });
        if (!inputs.size) continue;
        for (const { prevOut } of tx.inputs) {
          const key = `${prevOut.txid}:${prevOut.vout}`;
          if (inputs.has(key)) spent.add(key);
        }
      }
      expected = block.header.prevHash;
    }
    return { hits, spent };
  }
}
