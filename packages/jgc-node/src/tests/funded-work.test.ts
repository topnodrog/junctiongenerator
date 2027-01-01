import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  AssignedWorkJournal,
  executeVectorDot,
  workBuyerIdentity,
  workCancelSignatureHash,
  workJobAuthorizationHash,
  workMinerIdentity,
  workResultCommitment,
  workResultSignatureHash,
  type WorkJob,
} from "../broker/assigned-work.js";
import {
  buildJobSettlementAnchorScript,
  FundedSettlementLedger,
} from "../broker/funded-settlement.js";
import { createNetworkGenesis, TESTNET_NETWORK } from "../config/networks.js";
import { BASE_UNITS_PER_JGC } from "../consensus/emission.js";
import { txid, txSigHash } from "../consensus/utxo.js";
import { pqGenerateKeyPair, pqScriptPubKey, pqScriptSig, pqSignHash } from "../crypto/pq-signatures.js";
import { loadOrCreateTestnetParticipantIdentity, TestnetParticipant } from "../miner/testnet-participant.js";
import { DesignatedBlockProducer } from "../network/designated-producer.js";
import { JGCNode } from "../network/node.js";
import { dialPeer, startP2PServer } from "../network/transport.js";
import { BlockProducer, DEFAULT_MINERS, makeContribution, makeGenesisBlock, makePeer } from "../sim/harness.js";
import type { Block, NodeConfig, Transaction } from "../types/index.js";

describe("funded assigned-work rehearsal", () => {
  let directory: string;
  let now: number;
  let journal: AssignedWorkJournal;
  const key = pqGenerateKeyPair();
  const worker = workMinerIdentity(key.publicKey);
  const restart = () => new AssignedWorkJournal(directory, "funded-test", () => now);
  const create = (id = "job", units = "60") => journal.createFunded(id, 7, [2, -3], [4, 5], "buyer", units, 200);
  const complete = (job: WorkJob, target = journal) => target.completeSigned(job.jobId, key.publicKey,
    job.lease!.leaseId, "-7", workResultCommitment(job, "-7"), pqSignHash(key.privateKey, workResultSignatureHash(job, "-7")));
  const conserved = (available: bigint, reserved: bigint, paid: bigint) => {
    expect(journal.balance("buyer")).toBe(available);
    expect(journal.balance(worker)).toBe(paid);
    const job = journal.get("job");
    expect(job?.reservation?.status === "reserved" ? BigInt(job.reservation.amount) : 0n).toBe(reserved);
    expect(available + reserved + paid).toBe(100n);
  };
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "jgc-funded-"));
    now = 100;
    journal = restart();
    journal.credit("deposit", "buyer", "100");
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it("reserves once and records verified completion and worker credit in one durable event", () => {
    create();
    conserved(40n, 60n, 0n);
    journal = restart();
    const job = journal.leaseToKey("job", key.publicKey, 60);
    const before = readdirSync(directory).length;
    complete(job);
    expect(readdirSync(directory).length).toBe(before + 1);
    journal = restart(); // Includes a response lost after the durable completion.
    expect(journal.get("job")?.result?.output).toBe("-7");
    expect(journal.get("job")?.reservation?.status).toBe("paid");
    conserved(40n, 0n, 60n);
    expect(() => complete(job)).toThrow("completed");
    expect(() => journal.refund("job", "buyer")).toThrow("completed");
    conserved(40n, 0n, 60n);
  });

  it("rejects repeated funding, duplicate jobs and overspending from a second journal instance", () => {
    const competing = restart();
    create();
    expect(() => journal.credit("deposit", "buyer", "100")).toThrow("Duplicate");
    expect(() => create()).toThrow("duplicate");
    expect(() => competing.createFunded("other", 7, [1], [1], "buyer", "60", 200)).toThrow("Insufficient");
    expect(competing.get("other")).toBeUndefined();
    conserved(40n, 60n, 0n);
  });

  it.each(["0", "-1", "01", "1.0", "1e2", "9".repeat(31), "NaN"])("rejects noncanonical or excessive credit amount %s", units => {
    expect(() => journal.credit("bad", "buyer", units)).toThrow("amount");
    expect(() => create("job", units)).toThrow("amount");
    expect(journal.balance("buyer")).toBe(100n);
    expect(journal.get("job")).toBeUndefined();
  });

  it("refunds an unleased reservation once and prevents dispatch or reuse", () => {
    create();
    expect(() => journal.refund("job", "intruder")).toThrow("Unauthorized");
    journal.refund("job", "buyer");
    journal = restart();
    conserved(100n, 0n, 0n);
    expect(() => journal.refund("job", "buyer")).toThrow("refunded");
    expect(() => journal.leaseToKey("job", key.publicKey, 60)).toThrow("refunded");
    expect(() => create()).toThrow("duplicate");
  });

  it("protects active work then refunds at the exact lease deadline without paying a late worker", () => {
    create();
    const job = journal.leaseToKey("job", key.publicKey, 60);
    expect(() => journal.refund("job", "buyer")).toThrow("active");
    now = 160;
    expect(() => complete(job)).toThrow("expired");
    journal.refund("job", "buyer");
    expect(() => complete(job)).toThrow("refunded");
    journal = restart();
    conserved(100n, 0n, 0n);
  });

  it("rejects unsigned work, leases beyond funding expiry and expired reservations", () => {
    create();
    expect(() => journal.lease("job", "miner", 60)).toThrow("worker key");
    expect(() => journal.leaseToKey("job", key.publicKey, 101)).toThrow("deadline");
    const job = journal.leaseToKey("job", key.publicKey, 100);
    expect(() => journal.complete("job", worker, job.lease!.leaseId, "-7", workResultCommitment(job, "-7"))).toThrow("signature");
    now = 200;
    expect(() => complete(job)).toThrow("Expired reservation");
    expect(() => journal.leaseToKey("job", key.publicKey, 1)).toThrow("Expired reservation");
    journal.refund("job", "buyer");
    conserved(100n, 0n, 0n);
  });

  it("keeps credits reserved when output or signed funding terms are incorrect", () => {
    create();
    const job = journal.leaseToKey("job", key.publicKey, 60);
    for (const change of [{ amount: "59" }, { buyer: "intruder" }, { expiresAt: 199 }]) {
      const altered = { ...job, reservation: { ...job.reservation!, ...change } };
      expect(() => journal.completeSigned("job", key.publicKey, job.lease!.leaseId, "-7", workResultCommitment(job, "-7"),
        pqSignHash(key.privateKey, workResultSignatureHash(altered, "-7")))).toThrow("signature");
    }
    expect(() => journal.completeSigned("job", key.publicKey, job.lease!.leaseId, "999", workResultCommitment(job, "999"),
      pqSignHash(key.privateKey, workResultSignatureHash(job, "999")))).toThrow("Incorrect");
    conserved(40n, 60n, 0n);
  });

  it("fails closed after a torn settlement write instead of paying or refunding again", () => {
    create();
    journal.leaseToKey("job", key.publicKey, 60);
    writeFileSync(join(directory, "00000003.json"), '{"previous":');
    expect(() => restart()).toThrow();
    expect(() => journal.balance(worker)).toThrow();
    expect(() => journal.refund("job", "buyer")).toThrow();
  });

  it("rechecks funding during replay even when a corrupt event has a fresh checksum", () => {
    create();
    const path = join(directory, "00000001.json");
    const record = JSON.parse(readFileSync(path, "utf8"));
    record.event.funding.amount = "101";
    record.checksum = createHash("sha256").update(JSON.stringify([record.previous, record.event])).digest("hex");
    writeFileSync(path, JSON.stringify(record));
    expect(() => restart()).toThrow("Insufficient");
  });
});

describe("useful compute P2P receipt and consensus settlement lifecycle", () => {
  const J = (n: bigint): bigint => n * BASE_UNITS_PER_JGC;
  const buyerKey = pqGenerateKeyPair("a1".repeat(32));
  const workerKey = pqGenerateKeyPair("b2".repeat(32));
  let tempRoot: string;

  const fundedGenesis = (pub: string): Block => {
    const g = makeGenesisBlock();
    g.transactions = [
      { version: 1, inputs: [], outputs: [{ value: 0n, scriptPubKey: "6a" }], locktime: 0 },
      {
        version: 1,
        inputs: [{ prevOut: { txid: "00".repeat(32), vout: 0 }, scriptSig: "00", sequence: 0xffffffff }],
        outputs: [{ value: J(10n), scriptPubKey: pqScriptPubKey(pub) }],
        locktime: 0,
      },
    ];
    return g;
  };

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), "jgc-settlement-"));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it("delivers an independent participant receipt over WebSocket P2P and produces a new testnet block", async () => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const baseCfg = {
      listenPort: 0,
      rpcPort: 0,
      networkMagic: TESTNET_NETWORK.networkMagic,
      maxPeers: 8,
      enableBroker: false,
      junctionGeneratorMode: false,
      chainId: TESTNET_NETWORK.chainId,
      consensusVersion: TESTNET_NETWORK.consensusVersion,
      proofMode: TESTNET_NETWORK.proofMode,
      requireNetworkIdentity: true,
    } satisfies NodeConfig;

    const producerNode = new JGCNode(baseCfg, genesis);
    const participantNode = new JGCNode(baseCfg, genesis);
    const producer = new DesignatedBlockProducer(producerNode, 60);
    const identity = loadOrCreateTestnetParticipantIdentity(join(tempRoot, "participant-identity.json"));
    const participant = new TestnetParticipant(participantNode, identity);
    const server = await startP2PServer(producerNode, 0, "127.0.0.1");

    try {
      const peer = await dialPeer(participantNode, `ws://127.0.0.1:${server.port}`);
      const handshakeDeadline = Date.now() + 5000;
      while ((producerNode.peerCount() < 1 || participantNode.peerCount() < 1) && Date.now() < handshakeDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(producerNode.peerCount()).toBe(1);
      expect(peer.info.address).toContain("127.0.0.1");

      // Participant performs deterministic bounded work and broadcasts a signed pilot receipt.
      expect(executeVectorDot([12, -5], [4, 6])).toBe("18");
      await participant.tick();

      const receiptDeadline = Date.now() + 5000;
      while (producerNode.getChainInfo().pendingProofs < 1 && Date.now() < receiptDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(producerNode.getPendingProofs()).toHaveLength(1);
      expect(producerNode.getPendingProofs()[0]?.minerAddress).toBe(identity.address);

      // Producer assembles and validates a new testnet block including that receipt.
      const produced = await producer.tickNow();
      expect(produced).not.toBeNull();
      expect(produced?.header.height).toBe(1);
      expect(producerNode.getChainInfo().tipHeight).toBe(1);

      const syncDeadline = Date.now() + 5000;
      while (participantNode.getChainInfo().tipHeight < 1 && Date.now() < syncDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(participantNode.getChainInfo().tipHeight).toBe(1);
      expect(participantNode.getChainInfo().tipHash).toBe(producerNode.getChainInfo().tipHash);
      expect(participantNode.getBlockAtHeight(1)?.computeProofs.map((c) => c.minerAddress)).toContain(identity.address);
    } finally {
      await server.close();
    }
  }, 20000);

  it.each(["before", "after"])("recovers a stop %s node acceptance without allowing another payment", when => {
    const genesis = fundedGenesis(buyerKey.publicKey);
    const buyer = pqScriptPubKey(buyerKey.publicKey);
    genesis.transactions[1].outputs.push({ value: J(10n), scriptPubKey: buyer });
    const node = new JGCNode({
      listenPort: 0, rpcPort: 0, networkMagic: 0xD9B4BEF9, maxPeers: 8,
      enableBroker: false, junctionGeneratorMode: false,
    }, genesis);
    const network = "interrupted";
    const openWork = () => new AssignedWorkJournal(join(tempRoot, "work"), network, () => 100);
    const openLedger = () => new FundedSettlementLedger(join(tempRoot, "ledger"), network, openWork());
    const work = openWork();
    work.credit("funding", "buyer", "60");
    work.createFunded("job", 1, [2], [3], "buyer", "60", 300);
    const job = work.leaseToKey("job", workerKey.publicKey, 60);
    const result = workResultCommitment(job, "6");
    work.completeSigned("job", workerKey.publicKey, job.lease!.leaseId, "6", result,
      pqSignHash(workerKey.privateKey, workResultSignatureHash(job, "6")));
    const terms = { jobId: "job", workerScriptPubKey: pqScriptPubKey(workerKey.publicKey), minPayoutSatoshis: J(6n) };
    const pay = (vout: number): Transaction => {
      const tx: Transaction = {
        version: 1, locktime: 0,
        inputs: [{ prevOut: { txid: txid(genesis.transactions[1]), vout }, scriptSig: "", sequence: 0xffffffff }],
        outputs: [
          { value: J(6n), scriptPubKey: terms.workerScriptPubKey },
          { value: 0n, scriptPubKey: buildJobSettlementAnchorScript(network, "job", result) },
        ],
      };
      tx.inputs[0].scriptSig = pqScriptSig(pqSignHash(buyerKey.privateKey, txSigHash(tx)), buyerKey.publicKey);
      return tx;
    };

    const tx = pay(0);
    const other = pay(1); // Independently spendable, so the node alone cannot deduplicate this job.
    const incomplete = structuredClone(tx);
    incomplete.inputs[0].scriptSig = incomplete.inputs[0].scriptSig.split(" ")[0];
    expect(() => openLedger().submitSettlement({ ...terms, tx: incomplete, node })).toThrow(/rejected/);
    expect(openLedger().list()).toEqual([]);
    const submit = node.submitTransaction.bind(node);
    node.submitTransaction = payment => {
      if (when === "after") expect(submit(payment).ok).toBe(true);
      throw new Error("simulated stop");
    };
    expect(() => openLedger().submitSettlement({ ...terms, tx, node })).toThrow("simulated stop");
    node.submitTransaction = submit;
    expect(node.getMempool().map(txid)).toEqual(when === "after" ? [txid(tx)] : []);
    const restarted = openLedger();
    expect(node.checkTransaction(other).ok).toBe(true);
    expect(() => restarted.submitSettlement({ ...terms, tx: other, node })).toThrow(/different settlement/);
    expect(() => restarted.submitSettlement({ ...terms, tx: incomplete, node })).toThrow(/different settlement/);
    expect(() => restarted.submitSettlement({ ...terms, tx, node, minPayoutSatoshis: 1n })).toThrow(/different settlement/);
    expect(restarted.get("job")).toMatchObject({ txid: txid(tx), status: "prepared" });
    expect(restarted.reconcile(node)[0].status).toBe(when === "after" ? "submitted" : "prepared");
    expect(node.getMempool().map(txid)).toEqual(when === "after" ? [txid(tx)] : []);
    expect(restarted.submitSettlement({ ...terms, tx, node })).toMatchObject({ status: "submitted", txid: txid(tx) });
    expect(node.getMempool().map(txid)).toEqual([txid(tx)]);
    expect(openWork().balance(workMinerIdentity(workerKey.publicKey))).toBe(60n);

    const adopted = new FundedSettlementLedger(join(tempRoot, "adopted"), network, work);
    expect(() => adopted.submitSettlement({ ...terms, tx: incomplete, node })).toThrow(/inputs differ/);
    expect(adopted.submitSettlement({ ...terms, tx, node }).status).toBe("submitted");
    // Old single-entry journals can still observe confirmations but cannot send again.
    const path = join(tempRoot, "adopted", "00000000.json");
    const old = JSON.parse(readFileSync(path, "utf8"));
    delete old.event.signedInputsSha256;
    old.checksum = createHash("sha256").update(JSON.stringify([old.previous, old.event])).digest("hex");
    writeFileSync(path, JSON.stringify(old));
    expect(adopted.reconcile(node)[0].status).toBe("submitted");
    expect(() => adopted.submitSettlement({ ...terms, tx, node })).toThrow(/Legacy/);
  });

  it("traces buyer authorization, consensus settlement, restart persistence, and cancellation", async () => {
    const genesis = fundedGenesis(buyerKey.publicKey);
    const nodeDir = join(tempRoot, "node");
    const workDir = join(tempRoot, "work");
    const settlementDir = join(tempRoot, "settlement");
    let now = 1000;

    const nodeCfg: NodeConfig = {
      listenPort: 0,
      rpcPort: 0,
      networkMagic: 0xD9B4BEF9,
      maxPeers: 8,
      enableBroker: false,
      junctionGeneratorMode: false,
      dataDir: nodeDir,
    };

    const node = new JGCNode(nodeCfg, genesis);
    node.connectPeer(makePeer("miner", "inproc").conn);
    const producer = new BlockProducer(genesis);

    const work = new AssignedWorkJournal(workDir, "jgc-settlement-test", () => now);
    const ledger = new FundedSettlementLedger(settlementDir, "jgc-settlement-test", work);
    const buyerId = workBuyerIdentity(buyerKey.publicKey);
    work.credit("buyer-funding-1", buyerId, "100");

    // 1. Buyer-signed authorization for job-1.
    const jobAuth = workJobAuthorizationHash({
      network: "jgc-settlement-test",
      epoch: 1,
      jobId: "job-1",
      left: [10, -4],
      right: [3, 5],
      buyerPublicKey: buyerKey.publicKey,
      amount: "60",
      expiresAt: 1500,
    });
    work.createAuthorizedFunded({
      jobId: "job-1",
      epoch: 1,
      left: [10, -4],
      right: [3, 5],
      buyerPublicKey: buyerKey.publicKey,
      units: "60",
      expiresAt: 1500,
      buyerSignature: pqSignHash(buyerKey.privateKey, jobAuth),
    });

    // 2. Worker dispatch, execution, and signed completion.
    const leased = work.leaseToKey("job-1", workerKey.publicKey, 120);
    const output = executeVectorDot(leased.left, leased.right);
    expect(output).toBe("10");
    const commitment = workResultCommitment(leased, output);
    const workerSig = pqSignHash(workerKey.privateKey, workResultSignatureHash(leased, output));
    const completed = work.completeSigned("job-1", workerKey.publicKey, leased.lease!.leaseId, output, commitment, workerSig);
    expect(completed.reservation?.status).toBe("paid");

    // 3. Consensus UTXO settlement transaction with job/result OP_RETURN anchor.
    const fundingTxid = txid(genesis.transactions[1]!);
    const workerScript = pqScriptPubKey(workerKey.publicKey);
    const buyerScript = pqScriptPubKey(buyerKey.publicKey);
    const anchorScript = buildJobSettlementAnchorScript("jgc-settlement-test", "job-1", commitment);

    const wrongSettlement: Transaction = {
      version: 1,
      inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
      outputs: [
        { value: J(6n), scriptPubKey: workerScript },
        { value: J(3n), scriptPubKey: buyerScript },
      ],
      locktime: 0,
    };
    wrongSettlement.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(buyerKey.privateKey, txSigHash(wrongSettlement)), buyerKey.publicKey);
    expect(() => ledger.submitSettlement({
      jobId: "job-1",
      workerScriptPubKey: workerScript,
      minPayoutSatoshis: J(6n),
      tx: wrongSettlement,
      node,
    })).toThrow("OP_RETURN anchor");

    const settlementTx: Transaction = {
      version: 1,
      inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
      outputs: [
        { value: J(6n), scriptPubKey: workerScript },
        { value: J(3n), scriptPubKey: buyerScript },
        { value: 0n, scriptPubKey: anchorScript },
      ],
      locktime: 0,
    };
    settlementTx.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(buyerKey.privateKey, txSigHash(settlementTx)), buyerKey.publicKey);

    const submitted = ledger.submitSettlement({
      jobId: "job-1",
      workerScriptPubKey: workerScript,
      minPayoutSatoshis: J(6n),
      tx: settlementTx,
      node,
    });
    expect(submitted.status).toBe("submitted");
    expect(submitted.txid).toBe(txid(settlementTx));
    expect(node.getMempool().map(txid)).toEqual([submitted.txid]);

    // Restart before the first confirmation. The pending pool is in memory only.
    const cold = new JGCNode(nodeCfg, genesis);
    const reopened = new FundedSettlementLedger(settlementDir, "jgc-settlement-test", work);
    expect(cold.getMempool()).toHaveLength(0);
    expect(reopened.reconcile(cold)).toEqual([submitted]);
    expect(reopened.reconcile(cold)).toEqual([submitted]);
    expect(cold.getMempool()).toHaveLength(0);
    expect(readdirSync(settlementDir)).toHaveLength(2); // preparation and observed acceptance
    const retry = { jobId: "job-1", workerScriptPubKey: workerScript, minPayoutSatoshis: J(6n), tx: settlementTx, node: cold };
    expect(reopened.submitSettlement(retry)).toEqual(submitted);
    expect(reopened.submitSettlement(retry)).toEqual(submitted);
    expect(cold.getMempool().map(txid)).toEqual([txid(settlementTx)]);
    expect(readdirSync(settlementDir)).toHaveLength(2);
    expect(work.balance(workMinerIdentity(workerKey.publicKey))).toBe(60n);

    // Confirm settlement in block 1.
    const contribs = DEFAULT_MINERS.map((m) => makeContribution(m, 1));
    const block1 = producer.produceBlock(contribs, [settlementTx]);
    producer.confirmBlock(block1);
    await node.processMessage("miner", {
      type: "BLOCK" as never,
      payload: block1,
      timestamp: now,
      senderPublicKey: "",
      signature: "",
    });
    expect(node.getChainInfo().tipHeight).toBe(1);

    ledger.reconcile(node);
    const confirmed = ledger.get("job-1")!;
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.confirmedHeight).toBe(1);
    expect(node.getUTXOSet().get(txid(settlementTx), 0)?.value).toBe(J(6n));
    for (const gap of [null, { ...genesis, header: { ...genesis.header, timestamp: genesis.header.timestamp + 1 } }]) {
      expect(() => ledger.reconcile({
        getChainInfo: () => node.getChainInfo(),
        getBlockAtHeight: h => h === 0 ? gap : node.getBlockAtHeight(h),
        getMempool: () => [], checkTransaction: () => { throw new Error("Unexpected check"); },
        submitTransaction: () => { throw new Error("Unexpected submission"); },
      })).toThrow("Incomplete active chain");
    }
    expect(ledger.get("job-1")).toEqual(confirmed);

    // 4. Restart node + work journal + settlement ledger and verify idempotency.
    const restartedNode = new JGCNode(nodeCfg, genesis);
    const restartedWork = new AssignedWorkJournal(workDir, "jgc-settlement-test", () => now);
    const restartedLedger = new FundedSettlementLedger(settlementDir, "jgc-settlement-test", restartedWork);
    restartedLedger.reconcile(restartedNode);
    expect(restartedLedger.get("job-1")?.status).toBe("confirmed");
    expect(() => restartedLedger.submitSettlement({
      jobId: "job-1",
      workerScriptPubKey: workerScript,
      minPayoutSatoshis: J(6n),
      tx: settlementTx,
      node: restartedNode,
    })).toThrow("already exists");

    // 5. Buyer-authorized cancellation/refund on a second job after lease timeout.
    const cancelJobAuth = workJobAuthorizationHash({
      network: "jgc-settlement-test",
      epoch: 1,
      jobId: "job-cancel",
      left: [1, 2],
      right: [3, 4],
      buyerPublicKey: buyerKey.publicKey,
      amount: "20",
      expiresAt: 1500,
    });
    restartedWork.createAuthorizedFunded({
      jobId: "job-cancel",
      epoch: 1,
      left: [1, 2],
      right: [3, 4],
      buyerPublicKey: buyerKey.publicKey,
      units: "20",
      expiresAt: 1500,
      buyerSignature: pqSignHash(buyerKey.privateKey, cancelJobAuth),
    });
    restartedWork.leaseToKey("job-cancel", workerKey.publicKey, 30);
    const cancelSig = pqSignHash(
      buyerKey.privateKey,
      workCancelSignatureHash("jgc-settlement-test", "job-cancel", buyerId, "expired-lease"),
    );
    const cancellation = {
      jobId: "job-cancel",
      buyerPublicKey: buyerKey.publicKey,
      buyerSignature: cancelSig,
      reason: "expired-lease",
    };
    expect(() => restartedLedger.cancelAuthorizedJob(cancellation)).toThrow("active");

    now = 1030;
    const wrongNetwork = new FundedSettlementLedger(join(tempRoot, "other"), "other", restartedWork);
    expect(() => wrongNetwork.cancelAuthorizedJob(cancellation)).toThrow(/network/);
    expect(restartedWork.balance(buyerId)).toBe(20n);
    // Reopen settlement tracking from just before the work journal recorded the refund.
    const backup = join(tempRoot, "before-refund");
    cpSync(settlementDir, backup, { recursive: true });
    expect(restartedLedger.cancelAuthorizedJob(cancellation).status).toBe("cancelled_refunded");
    const afterRefund = readdirSync(workDir);
    const recovered = new FundedSettlementLedger(backup, "jgc-settlement-test",
      new AssignedWorkJournal(workDir, "jgc-settlement-test", () => now));
    expect(() => recovered.cancelAuthorizedJob({ ...cancellation, reason: "changed" })).toThrow(/cancellation/);
    expect(() => recovered.cancelAuthorizedJob({ ...cancellation, buyerSignature: "00" })).toThrow(/cancellation/);
    expect(recovered.get("job-cancel")).toBeUndefined();
    const cancelled = recovered.cancelAuthorizedJob(cancellation);
    expect(cancelled.cancellationReason).toBe("expired-lease");
    expect(cancelled.status).toBe("cancelled_refunded");
    expect(() => recovered.cancelAuthorizedJob(cancellation)).toThrow("tracking started");
    expect(readdirSync(workDir)).toEqual(afterRefund);
    expect(restartedWork.balance(buyerId)).toBe(40n);
    expect(() => restartedLedger.submitSettlement({
      jobId: "job-cancel",
      workerScriptPubKey: workerScript,
      minPayoutSatoshis: J(1n),
      tx: settlementTx,
      node: restartedNode,
    })).toThrow("already exists");

    // 6. Reject insufficient worker payout or wrong network, and fail closed on torn settlement journal.
    const smallTx: Transaction = {
      version: 1,
      inputs: [{ prevOut: { txid: fundingTxid, vout: 0 }, scriptSig: "", sequence: 0xffffffff }],
      outputs: [
        { value: J(5n), scriptPubKey: workerScript },
        { value: 0n, scriptPubKey: anchorScript },
      ],
      locktime: 0,
    };
    smallTx.inputs[0]!.scriptSig = pqScriptSig(pqSignHash(buyerKey.privateKey, txSigHash(smallTx)), buyerKey.publicKey);
    const otherJobAuth = workJobAuthorizationHash({
      network: "jgc-settlement-test",
      epoch: 1,
      jobId: "job-small",
      left: [2, 3],
      right: [4, 5],
      buyerPublicKey: buyerKey.publicKey,
      amount: "10",
      expiresAt: 1500,
    });
    restartedWork.createAuthorizedFunded({
      jobId: "job-small",
      epoch: 1,
      left: [2, 3],
      right: [4, 5],
      buyerPublicKey: buyerKey.publicKey,
      units: "10",
      expiresAt: 1500,
      buyerSignature: pqSignHash(buyerKey.privateKey, otherJobAuth),
    });
    const smallLease = restartedWork.leaseToKey("job-small", workerKey.publicKey, 60);
    const smallOut = executeVectorDot(smallLease.left, smallLease.right);
    const smallCommit = workResultCommitment(smallLease, smallOut);
    restartedWork.completeSigned(
      "job-small",
      workerKey.publicKey,
      smallLease.lease!.leaseId,
      smallOut,
      smallCommit,
      pqSignHash(workerKey.privateKey, workResultSignatureHash(smallLease, smallOut)),
    );
    expect(() => restartedLedger.submitSettlement({
      jobId: "job-small",
      workerScriptPubKey: workerScript,
      minPayoutSatoshis: J(6n),
      tx: smallTx,
      node: restartedNode,
    })).toThrow("expected amount");

    expect(() => new FundedSettlementLedger(settlementDir, "other-network", restartedWork)).toThrow("Corrupt");
    writeFileSync(join(settlementDir, "00000004.json"), '{"previous":');
    expect(() => new FundedSettlementLedger(settlementDir, "jgc-settlement-test", restartedWork)).toThrow();
  });
});
