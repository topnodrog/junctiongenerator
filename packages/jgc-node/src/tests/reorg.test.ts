/**
 * @file src/tests/reorg.test.ts
 * @description Fork choice + chain reorganization: the node follows the heaviest
 * known branch, switching atomically when a competing branch outweighs the tip,
 * and the post-reorg state matches having mined that branch from the start.
 */

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Block, MinerComputeContribution, Transaction } from "../types/index.js";
import { MessageType as MT } from "../types/index.js";
import { JGCNode } from "../network/node.js";
import { txid, txSigHash } from "../consensus/utxo.js";
import { hashBlockHeader } from "../consensus/block.js";
import { pqScriptPubKey, pqSignHash, pqScriptSig, pqGenerateKeyPair } from "../crypto/pq-signatures.js";
import { BASE_UNITS_PER_JGC } from "../consensus/emission.js";
import {
  AssignedWorkJournal,
  executeVectorDot,
  workBuyerIdentity,
  workJobAuthorizationHash,
  workResultCommitment,
  workResultSignatureHash,
} from "../broker/assigned-work.js";
import {
  buildJobSettlementAnchorScript,
  FundedSettlementLedger,
} from "../broker/funded-settlement.js";
import {
  makeGenesisBlock, makePeer, makeMessage, makeContribution, BlockProducer, DEFAULT_MINERS,
} from "../sim/harness.js";
import type { NodeConfig } from "../types/index.js";

const J = (n: bigint): bigint => n * BASE_UNITS_PER_JGC;
const alice = pqGenerateKeyPair("aa".repeat(32));
const bob = pqGenerateKeyPair("bb".repeat(32));

const cfg = (): NodeConfig => ({ listenPort: 0, rpcPort: 0, networkMagic: 0xD9B4BEF9, maxPeers: 8, enableBroker: false, junctionGeneratorMode: false });
const contribs = (height: number): MinerComputeContribution[] => DEFAULT_MINERS.map(m => makeContribution(m, height));

function node(genesis: Block): JGCNode {
  const n = new JGCNode(cfg(), genesis);
  n.connectPeer(makePeer("peer", "inproc").conn);
  return n;
}
const feed = (n: JGCNode, b: Block): Promise<void> => n.processMessage("peer", makeMessage(MT.BLOCK, b));

/** Total value across the UTXO set (for conservation checks). */
function utxoTotal(n: JGCNode): bigint {
  let sum = 0n;
  for (const { entry } of n.getUTXOSet().entries()) sum += entry.value;
  return sum;
}

/** Genesis carrying a spendable, non-coinbase output funding `pub` with 10 JGC.
 *  Lives in the genesis tx set, so it survives a rebuild-from-genesis reorg. */
function fundedGenesis(pub: string): Block {
  const g = makeGenesisBlock();
  g.transactions = [
    { version: 1, inputs: [], outputs: [{ value: 0n, scriptPubKey: "6a" }], locktime: 0 }, // coinbase placeholder
    { version: 1, inputs: [{ prevOut: { txid: "00".repeat(32), vout: 0 }, scriptSig: "00", sequence: 0xFFFFFFFF }],
      outputs: [{ value: J(10n), scriptPubKey: pqScriptPubKey(pub) }], locktime: 0 },
  ];
  return g;
}

describe("fork choice + reorg", () => {
  test("switches to a heavier competing branch and matches a from-scratch chain", async () => {
    const genesis = makeGenesisBlock();
    const n = node(genesis);
    const pA = new BlockProducer(makeGenesisBlock());
    const pB = new BlockProducer(makeGenesisBlock(), { timeOffsetSec: 7 });

    // Branch A: a single block becomes the tip.
    const a1 = pA.produceBlock(contribs(1)); pA.confirmBlock(a1);
    await feed(n, a1);
    expect(n.getChainInfo().tipHeight).toBe(1);

    // Branch B: two blocks from genesis. b1 ties A (stays a side branch)…
    const b1 = pB.produceBlock(contribs(1)); pB.confirmBlock(b1);
    const b2 = pB.produceBlock(contribs(2)); pB.confirmBlock(b2);
    await feed(n, b1);
    expect(n.getChainInfo().tipHash).toBe(hash(a1)); // tie → first-seen tip holds

    // …then b2 makes B heavier → reorg onto B.
    await feed(n, b2);
    expect(n.getChainInfo().tipHeight).toBe(2);
    expect(n.getChainInfo().tipHash).toBe(hash(b2));

    // Reference node that only ever saw branch B must have identical state.
    const ref = node(makeGenesisBlock());
    await feed(ref, b1); await feed(ref, b2);
    expect(n.getChainInfo().tipHash).toBe(ref.getChainInfo().tipHash);
    expect(n.getEpochState().pendingRewardPool).toBe(ref.getEpochState().pendingRewardPool);
    expect(utxoTotal(n)).toBe(utxoTotal(ref));
  });

  test("does not reorg to an equal-or-lighter branch", async () => {
    const n = node(makeGenesisBlock());
    const pA = new BlockProducer(makeGenesisBlock());
    const pB = new BlockProducer(makeGenesisBlock(), { timeOffsetSec: 7 });
    const a1 = pA.produceBlock(contribs(1)); pA.confirmBlock(a1);
    const a2 = pA.produceBlock(contribs(2)); pA.confirmBlock(a2);
    const b1 = pB.produceBlock(contribs(1));
    await feed(n, a1); await feed(n, a2);
    const tip = n.getChainInfo().tipHash;
    await feed(n, b1); // lighter side branch
    expect(n.getChainInfo().tipHash).toBe(tip);
    expect(n.getChainInfo().tipHeight).toBe(2);
  });

  test("reorg returns the abandoned branch's txs to the mempool and undoes its spend", async () => {
    const genesis = fundedGenesis(alice.publicKey);
    const n = node(genesis);
    const pA = new BlockProducer(genesis);
    const pB = new BlockProducer(genesis, { timeOffsetSec: 7 });

    // alice → bob spend confirmed only on branch A.
    const fundingTxid = txid(genesis.transactions[1]!);
    const spend: Transaction = {
      version: 1,
      inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xFFFFFFFF }],
      outputs: [
        { value: J(6n), scriptPubKey: pqScriptPubKey(bob.publicKey) },
        { value: J(3n), scriptPubKey: pqScriptPubKey(alice.publicKey) }, // change; fee = 1 JGC
      ],
      locktime: 0,
    };
    spend.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(alice.privateKey, txSigHash(spend)), alice.publicKey);

    // Put the spend in the mempool (as a miner would) so the reorg can return it.
    expect(n.submitTransaction(spend).ok).toBe(true);
    const a1 = pA.produceBlock(contribs(1), [spend]); pA.confirmBlock(a1);
    await feed(n, a1);
    expect(n.getChainInfo().tipHeight).toBe(1);
    expect(n.getUTXOSet().has(fundingTxid, 0)).toBe(false);     // alice's coin spent on A
    expect(n.getUTXOSet().has(txid(spend), 0)).toBe(true);      // bob's 6 JGC exists on A

    // Heavier branch B (no spend) → reorg.
    const b1 = pB.produceBlock(contribs(1)); pB.confirmBlock(b1);
    const b2 = pB.produceBlock(contribs(2)); pB.confirmBlock(b2);
    await feed(n, b1); await feed(n, b2);
    expect(n.getChainInfo().tipHeight).toBe(2);

    // The spend is undone: alice's funding is unspent again, bob's output is gone,
    // and the disconnected spend is back in the mempool (valid against the new tip).
    expect(n.getUTXOSet().has(fundingTxid, 0)).toBe(true);
    expect(n.getUTXOSet().has(txid(spend), 0)).toBe(false);
    expect(n.getMempool().map(txid)).toContain(txid(spend));
  });

  test("reorg re-queues funded work settlement then re-confirms once on the winning branch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jgc-reorg-settle-"));
    try {
      const genesis = fundedGenesis(alice.publicKey);
      const nodeDir = join(dir, "node");
      const workDir = join(dir, "work");
      const settlementDir = join(dir, "settlement");
      const nodeCfg: NodeConfig = { ...cfg(), dataDir: nodeDir };
      const n = new JGCNode(nodeCfg, genesis);
      n.connectPeer(makePeer("peer", "inproc").conn);

      const pA = new BlockProducer(genesis);
      const pB = new BlockProducer(genesis, { timeOffsetSec: 7 });

      const work = new AssignedWorkJournal(workDir, "reorg-settle", () => 500);
      const ledger = new FundedSettlementLedger(settlementDir, "reorg-settle", work);
      const buyerId = workBuyerIdentity(alice.publicKey);
      work.credit("dep-1", buyerId, "100");
      work.createAuthorizedFunded({
        jobId: "job-reorg",
        epoch: 1,
        left: [7, 8],
        right: [2, -1],
        buyerPublicKey: alice.publicKey,
        units: "60",
        expiresAt: 1000,
        buyerSignature: pqSignHash(alice.privateKey, workJobAuthorizationHash({
          network: "reorg-settle",
          epoch: 1,
          jobId: "job-reorg",
          left: [7, 8],
          right: [2, -1],
          buyerPublicKey: alice.publicKey,
          amount: "60",
          expiresAt: 1000,
        })),
      });
      const leased = work.leaseToKey("job-reorg", bob.publicKey, 120);
      const output = executeVectorDot(leased.left, leased.right);
      const commitment = workResultCommitment(leased, output);
      work.completeSigned(
        "job-reorg",
        bob.publicKey,
        leased.lease!.leaseId,
        output,
        commitment,
        pqSignHash(bob.privateKey, workResultSignatureHash(leased, output)),
      );

      const fundingTxid = txid(genesis.transactions[1]!);
      const bobScript = pqScriptPubKey(bob.publicKey);
      const settlementTx: Transaction = {
        version: 1,
        inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
        outputs: [
          { value: J(6n), scriptPubKey: bobScript },
          { value: J(3n), scriptPubKey: pqScriptPubKey(alice.publicKey) },
          { value: 0n, scriptPubKey: buildJobSettlementAnchorScript("reorg-settle", "job-reorg", commitment) },
        ],
        locktime: 0,
      };
      settlementTx.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(alice.privateKey, txSigHash(settlementTx)), alice.publicKey);

      ledger.submitSettlement({
        jobId: "job-reorg",
        workerScriptPubKey: bobScript,
        minPayoutSatoshis: J(6n),
        tx: settlementTx,
        node: n,
      });

      const a1 = pA.produceBlock(contribs(1), [settlementTx]); pA.confirmBlock(a1);
      await feed(n, a1);
      ledger.reconcile(n);
      expect(ledger.get("job-reorg")).toMatchObject({
        status: "confirmed",
        confirmedHeight: 1,
        confirmedBlockHash: hash(a1),
        reorgCount: 0,
      });
      expect(n.getUTXOSet().get(txid(settlementTx), 0)?.value).toBe(J(6n));

      // Heavier Branch B omits settlementTx on b1/b2 -> reorg disconnects a1 and returns tx to mempool.
      const b1 = pB.produceBlock(contribs(1)); pB.confirmBlock(b1);
      const b2 = pB.produceBlock(contribs(2)); pB.confirmBlock(b2);
      await feed(n, b1);
      await feed(n, b2);
      expect(n.getChainInfo().tipHeight).toBe(2);

      ledger.reconcile(n);
      expect(ledger.get("job-reorg")).toMatchObject({
        status: "pending_reconfirm",
        lastOrphanedBlockHash: hash(a1),
        lastOrphanedHeight: 1,
        reorgCount: 1,
      });
      expect(n.getUTXOSet().has(txid(settlementTx), 0)).toBe(false);
      expect(n.getMempool().map(txid)).toContain(txid(settlementTx));

      const cold = new JGCNode(nodeCfg, genesis);
      expect(cold.getMempool()).toHaveLength(0);
      expect(ledger.reconcile(cold)).toEqual([expect.objectContaining({
        status: "pending_reconfirm", reorgCount: 1, lastOrphanedBlockHash: hash(a1),
      })]);

      // Branch B mines b3 including settlementTx -> re-confirmed exactly once, persists across restart.
      const b3 = pB.produceBlock(contribs(3), [settlementTx]); pB.confirmBlock(b3);
      await feed(n, b3);
      ledger.reconcile(n);
      expect(ledger.get("job-reorg")).toMatchObject({
        status: "confirmed",
        confirmedHeight: 3,
        confirmedBlockHash: hash(b3),
        reorgCount: 1,
      });
      expect(n.getUTXOSet().get(txid(settlementTx), 0)?.value).toBe(J(6n));

      const restartedNode = new JGCNode(nodeCfg, genesis);
      const saved = restartedNode.getBlockAtHeight(3)!.transactions.find(tx => txid(tx) === txid(settlementTx));
      expect(saved?.inputs[0].scriptSig === settlementTx.inputs[0].scriptSig).toBe(true);
      const fresh = node(genesis);
      await feed(fresh, b1);
      await feed(fresh, b2);
      expect(fresh.submitTransaction(saved!).ok).toBe(true);
      const restartedWork = new AssignedWorkJournal(workDir, "reorg-settle", () => 500);
      const restartedLedger = new FundedSettlementLedger(settlementDir, "reorg-settle", restartedWork);
      restartedLedger.reconcile(restartedNode);
      expect(restartedLedger.get("job-reorg")?.confirmedBlockHash).toBe(hash(b3));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reorg invalidates funded work settlement when the winning branch double-spends the buyer UTXO", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jgc-reorg-invalid-"));
    try {
      const genesis = fundedGenesis(alice.publicKey);
      const n = node(genesis);
      const pA = new BlockProducer(genesis);
      const pB = new BlockProducer(genesis, { timeOffsetSec: 7 });

      const work = new AssignedWorkJournal(join(dir, "work"), "reorg-invalid", () => 500);
      const ledger = new FundedSettlementLedger(join(dir, "settlement"), "reorg-invalid", work);
      const buyerId = workBuyerIdentity(alice.publicKey);
      work.credit("dep-1", buyerId, "100");
      work.createAuthorizedFunded({
        jobId: "job-conflict",
        epoch: 1,
        left: [3, 4],
        right: [5, 6],
        buyerPublicKey: alice.publicKey,
        units: "60",
        expiresAt: 1000,
        buyerSignature: pqSignHash(alice.privateKey, workJobAuthorizationHash({
          network: "reorg-invalid",
          epoch: 1,
          jobId: "job-conflict",
          left: [3, 4],
          right: [5, 6],
          buyerPublicKey: alice.publicKey,
          amount: "60",
          expiresAt: 1000,
        })),
      });
      const leased = work.leaseToKey("job-conflict", bob.publicKey, 120);
      const output = executeVectorDot(leased.left, leased.right);
      const commitment = workResultCommitment(leased, output);
      work.completeSigned(
        "job-conflict",
        bob.publicKey,
        leased.lease!.leaseId,
        output,
        commitment,
        pqSignHash(bob.privateKey, workResultSignatureHash(leased, output)),
      );

      const fundingTxid = txid(genesis.transactions[1]!);
      const bobScript = pqScriptPubKey(bob.publicKey);
      const settlementTx: Transaction = {
        version: 1,
        inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
        outputs: [
          { value: J(6n), scriptPubKey: bobScript },
          { value: J(3n), scriptPubKey: pqScriptPubKey(alice.publicKey) },
          { value: 0n, scriptPubKey: buildJobSettlementAnchorScript("reorg-invalid", "job-conflict", commitment) },
        ],
        locktime: 0,
      };
      settlementTx.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(alice.privateKey, txSigHash(settlementTx)), alice.publicKey);

      ledger.submitSettlement({
        jobId: "job-conflict",
        workerScriptPubKey: bobScript,
        minPayoutSatoshis: J(6n),
        tx: settlementTx,
        node: n,
      });
      // This backup has never seen a confirmation.
      const backup = join(dir, "before-confirmation");
      cpSync(join(dir, "settlement"), backup, { recursive: true });
      const preparing = join(dir, "before-acceptance");
      const interrupted = new FundedSettlementLedger(preparing, "reorg-invalid", work);
      cpSync(join(backup, "00000000.json"), join(preparing, "00000000.json"));
      expect(interrupted.get("job-conflict")?.status).toBe("prepared");

      const a1 = pA.produceBlock(contribs(1), [settlementTx]); pA.confirmBlock(a1);
      await feed(n, a1);
      ledger.reconcile(n);
      expect(ledger.get("job-conflict")?.status).toBe("confirmed");

      // Competing Branch B spends the same buyer funding UTXO back to Alice before overtaking A.
      const conflictingSpend: Transaction = {
        version: 1,
        inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
        outputs: [{ value: J(10n), scriptPubKey: pqScriptPubKey(alice.publicKey) }],
        locktime: 0,
      };
      conflictingSpend.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(alice.privateKey, txSigHash(conflictingSpend)), alice.publicKey);

      const b1 = pB.produceBlock(contribs(1), [conflictingSpend]); pB.confirmBlock(b1);
      const b2 = pB.produceBlock(contribs(2)); pB.confirmBlock(b2);
      await feed(n, b1);
      await feed(n, b2);

      ledger.reconcile(n);
      expect(ledger.get("job-conflict")).toMatchObject({
        status: "orphaned_invalid",
        lastOrphanedBlockHash: hash(a1),
        lastOrphanedHeight: 1,
        reorgCount: 1,
      });
      expect(n.getUTXOSet().has(txid(settlementTx), 0)).toBe(false);
      expect(n.getUTXOSet().get(txid(conflictingSpend), 0)?.value).toBe(J(10n));
      expect(n.getMempool()).toHaveLength(0);
      const restored = new FundedSettlementLedger(backup, "reorg-invalid", work);
      expect(restored.reconcile(n)[0]).toMatchObject({ status: "orphaned_invalid", reorgCount: 0 });
      expect(interrupted.reconcile(n)[0].status).toBe("orphaned_invalid");

      // The competing spend itself can be displaced. No payment is implied.
      const pC = new BlockProducer(genesis, { timeOffsetSec: 15 });
      for (let height = 1; height <= 3; height++) {
        const next = pC.produceBlock(contribs(height));
        pC.confirmBlock(next);
        await feed(n, next);
      }
      expect(n.getUTXOSet().has(fundingTxid, 0)).toBe(true);
      const recovered = ledger.reconcile(n);
      expect(recovered).toEqual([expect.objectContaining({
        status: "pending_reconfirm", reorgCount: 1, lastOrphanedBlockHash: hash(a1),
      })]);
      expect(ledger.reconcile(n)).toEqual(recovered);
      expect(restored.reconcile(n)[0]).toMatchObject({ status: "submitted", reorgCount: 0 });
      expect(interrupted.reconcile(n)[0].status).toBe("prepared");
      expect(new FundedSettlementLedger(backup, "reorg-invalid", work).list()).toEqual(restored.list());
      expect(n.getUTXOSet().has(txid(settlementTx), 0)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const hash = (b: Block): string => hashBlockHeader(b.header);
