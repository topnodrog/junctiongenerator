import { createNetworkGenesis, TESTNET_NETWORK } from "../config/networks.js";
import { DesignatedBlockProducer } from "../network/designated-producer.js";
import { JGCNode } from "../network/node.js";
import { explorerSnapshot } from "../network/public-testnet-api.js";
import { evaluateExplorerEvidence, parseExplorerEvidence } from "../ops/soak-evidence.js";
import type { NodeConfig } from "../types/index.js";

function node(): JGCNode {
  const config: NodeConfig = {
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
  };
  return new JGCNode(config, createNetworkGenesis(TESTNET_NETWORK));
}

describe("public soak evidence", () => {
  test("reports canonical zero-premine supply conservation", () => {
    const testNode = node();
    const snapshot = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));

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
    expect(evaluateExplorerEvidence(snapshot)).toMatchObject({
      status: "warn",
      summary: { failures: 0, warnings: 2 },
      observed: { height: 0, settlementsCompleted: 0, participantCount: 0 },
    });
  });

  test("fails evidence when accounted and scheduled supply diverge", () => {
    const testNode = node();
    const snapshot = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));
    snapshot.issuance.accountedSupplyJGTC = "49";
    snapshot.issuance.supplyConserved = false;

    const report = evaluateExplorerEvidence(snapshot);
    expect(report.status).toBe("fail");
    expect(report.checks).toContainEqual(expect.objectContaining({
      id: "issuance.conservation",
      severity: "fail",
    }));
  });

  test("rejects matching supply totals that violate the local reward schedule", () => {
    const testNode = node();
    const snapshot = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));
    snapshot.issuance.accountedSupplyJGTC = snapshot.issuance.expectedSupplyJGTC = "51";
    snapshot.issuance.pendingEmissionJGTC = snapshot.epoch.pendingRewardPoolJGTC = "51";
    expect(evaluateExplorerEvidence(snapshot).checks).toContainEqual(expect.objectContaining({
      id: "issuance.conservation", severity: "fail",
    }));
  });

  test("binds the epoch, position and genesis to chain height", () => {
    const testNode = node();
    const snapshot = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));
    snapshot.epoch.index++;
    expect(evaluateExplorerEvidence(snapshot).status).toBe("fail");
    snapshot.epoch.index--;
    snapshot.epoch.blockIndex++;
    snapshot.epoch.blocksRemaining--;
    snapshot.epoch.nextSettlementHeight--;
    snapshot.tipHash = snapshot.recentBlocks[0]!.hash = "a".repeat(64);
    const failed = evaluateExplorerEvidence(snapshot).checks.filter(check => check.severity === "fail");
    expect(failed.map(check => check.id)).toEqual(["epoch.progress", "chain.recent-continuity"]);
  });

  test("accepts a freshly reset epoch at a settlement boundary", () => {
    const testNode = node();
    const snapshot = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));
    snapshot.height = 143;
    snapshot.epoch.index = 1;
    snapshot.epoch.blockIndex = 0;
    snapshot.epoch.blocksRemaining = 144;
    snapshot.epoch.nextSettlementHeight = 287;
    snapshot.issuance.settlementsCompleted = 1;
    snapshot.issuance.accountedSupplyJGTC = snapshot.issuance.expectedSupplyJGTC = "7200";
    snapshot.issuance.utxoSupplyJGTC = "7200";
    snapshot.issuance.pendingEmissionJGTC = snapshot.epoch.pendingRewardPoolJGTC = "0";

    const checks = () => evaluateExplorerEvidence(snapshot).checks;
    for (const id of ["epoch.progress", "issuance.conservation"]) {
      expect(checks()).toContainEqual(expect.objectContaining({ id, severity: "pass" }));
    }
    snapshot.issuance.utxoSupplyJGTC = "7199";
    snapshot.issuance.pendingEmissionJGTC = snapshot.epoch.pendingRewardPoolJGTC = "1";
    expect(checks()).toContainEqual(expect.objectContaining({ id: "issuance.conservation", severity: "fail" }));
  });

  test("rejects incomplete public responses before recording evidence", () => {
    expect(() => parseExplorerEvidence({ network: TESTNET_NETWORK.chainId }))
      .toThrow("explorer.epoch must be a JSON object");
  });

  test("persists only aggregate fields and rejects private strings in public slots", () => {
    const testNode = node();
    const clean = explorerSnapshot(testNode, new DesignatedBlockProducer(testNode));
    const snapshot = parseExplorerEvidence({ ...clean, secret: "private",
      epoch: { ...clean.epoch, participants: ["private"] }, producer: { lastError: "private" },
      recentBlocks: clean.recentBlocks.map(b => ({ ...b, name: "private" })) });
    expect(snapshot).toEqual(clean);
    expect(() => parseExplorerEvidence({ ...snapshot, tipHash: "private" })).toThrow();
    expect(() => parseExplorerEvidence({ ...snapshot, height: { address: "private" } })).toThrow();
    snapshot.epoch.recordedParticipationWeight = 12;
    expect(evaluateExplorerEvidence(snapshot).status).toBe("fail");
  });
});
