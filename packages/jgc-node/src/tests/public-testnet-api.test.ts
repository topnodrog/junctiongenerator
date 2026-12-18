import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { TESTNET_NETWORK, createNetworkGenesis } from "../config/networks.js";
import { quantumAddressFromPublicKey, quantumGenerateKeyPair } from "../crypto/pq.js";
import { DesignatedBlockProducer } from "../network/designated-producer.js";
import { JGCNode } from "../network/node.js";
import {
  addressBalance,
  explorerSnapshot,
} from "../network/public-testnet-api.js";
import { startStatusServer } from "../network/status-server.js";
import {
  loadOrCreateTestnetParticipantIdentity,
  TestnetParticipant,
} from "../miner/testnet-participant.js";

const tempDirs: string[] = [];

function tempDir(): string {
  const path = mkdtempSync(join(tmpdir(), "jgc-public-api-"));
  tempDirs.push(path);
  return path;
}

function node(): JGCNode {
  return new JGCNode({
    listenPort: 0,
    rpcPort: 0,
    networkMagic: TESTNET_NETWORK.networkMagic,
    maxPeers: 4,
    enableBroker: false,
    junctionGeneratorMode: false,
    chainId: TESTNET_NETWORK.chainId,
    consensusVersion: TESTNET_NETWORK.consensusVersion,
    proofMode: TESTNET_NETWORK.proofMode,
    requireNetworkIdentity: false,
  }, createNetworkGenesis(TESTNET_NETWORK));
}

afterEach(() => {
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("public JGTC testnet explorer", () => {
  it("keeps one persistent participation identity across restarts", () => {
    const path = join(tempDir(), "participant.json");
    const first = loadOrCreateTestnetParticipantIdentity(path);
    const second = loadOrCreateTestnetParticipantIdentity(path);
    expect(first.address).toMatch(/^1QGC[0-9a-f]{40}$/);
    expect(second).toEqual(first);
  });

  it("advances the canonical chain from a signed pilot participation receipt", async () => {
    const testNode = node();
    const identity = loadOrCreateTestnetParticipantIdentity(join(tempDir(), "participant.json"));
    const participant = new TestnetParticipant(testNode, identity);
    const producer = new DesignatedBlockProducer(testNode);
    await participant.tick();
    expect(testNode.getChainInfo().pendingProofs).toBe(1);
    await expect(producer.tickNow()).resolves.not.toBeNull();
    expect(testNode.getChainInfo().tipHeight).toBe(1);
    const summary = explorerSnapshot(testNode, producer);
    expect(summary.epoch.participantCount).toBe(1);
    expect(summary.epoch.recordedParticipationWeight).toBeGreaterThan(0);
    expect(summary.recentBlocks[0].contributionCount).toBe(1);
    expect(JSON.stringify(summary)).not.toContain(identity.address);
  });

  it("reports zero-premine issuance and balances from canonical chain state", () => {
    const testNode = node();
    const producer = new DesignatedBlockProducer(testNode);
    const snapshot = explorerSnapshot(testNode, producer);

    expect(snapshot.network).toBe(TESTNET_NETWORK.chainId);
    expect(snapshot.currencySymbol).toBe("JGTC");
    expect(snapshot.targetBlockIntervalSec).toBe(600);
    expect(snapshot.height).toBe(0);
    expect(snapshot.recentBlocks).toHaveLength(1);
    expect(snapshot.recentBlocks[0]?.height).toBe(0);
    expect(snapshot.health).toBe("waiting");
    expect(snapshot.issuance).toEqual({
      preminedJGTC: "0",
      genesisSpendableSupplyJGTC: "0",
      settlementIntervalBlocks: 144,
      settlementsCompleted: 0,
      utxoSupplyJGTC: "0",
      pendingEmissionJGTC: "50",
      accountedSupplyJGTC: "50",
      expectedSupplyJGTC: "50",
      supplyConserved: true,
    });
    expect(snapshot.epoch).toMatchObject({ blocksRemaining: 143, nextSettlementHeight: 143 });
    const key = quantumGenerateKeyPair("91".repeat(32));
    expect(addressBalance(testNode, quantumAddressFromPublicKey(key.publicKey))).toMatchObject({
      currencySymbol: "JGTC",
      balanceJGTC: "0",
      pendingJGTC: "0",
      asOfHeight: 0,
    });
  });

  it("filters nested identifiers from HTTP responses, including unexpected provider fields", async () => {
    const testNode = node();
    const producer = new DesignatedBlockProducer(testNode);
    const clean = explorerSnapshot(testNode, producer);
    const privateValue = "1QGC" + "a".repeat(40);
    const raw = {
      ...clean, producer: { lastError: privateValue }, hostname: privateValue,
      epoch: { ...clean.epoch, participants: [{ address: privateValue, projectedJGTC: "1" }] },
      issuance: { ...clean.issuance, address: privateValue },
      recentBlocks: clean.recentBlocks.map(b => ({ ...b, participants: [privateValue] })),
    };
    const handle = await startStatusServer(() => ({
      running: true,
      version: "test",
      network: TESTNET_NETWORK.chainId,
      startedAt: Date.now(),
      uptimeSec: 0,
      height: 0,
      peerCount: 0,
      chain: true,
      address: null,
      label: null,
      balanceJGC: "0",
      pendingJGC: "0",
      model: null,
      role: "back-checker",
      participating: false,
    }), {
      host: "127.0.0.1",
      port: 0,
      publicApi: { explorer: () => raw },
      localBalance: address => addressBalance(testNode, address),
      statusToken: "operator-only",
    });

    try {
      const response = await fetch(`http://127.0.0.1:${handle.port}/explorer`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(clean);
      const endpoint = `http://127.0.0.1:${handle.port}/balance?address=${privateValue}`;
      expect((await fetch(endpoint)).status).toBe(401);
      const headers = { Authorization: "Bearer operator-only" };
      expect((await fetch(endpoint, { headers })).status).toBe(200);
      expect((await fetch(endpoint, { headers: { ...headers, Origin: "https://junctiongenerator.net" } })).status).toBe(403);
      expect((await fetch(`http://127.0.0.1:${handle.port}/unknown`)).status).toBe(404);
    } finally {
      await handle.close();
    }
  });
});
