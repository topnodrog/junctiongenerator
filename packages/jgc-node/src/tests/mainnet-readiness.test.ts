import { describe, expect, test } from "@jest/globals";
import {
  assertMainnetLaunchAllowed,
  assertMainnetRuntimeAllowed,
  evaluateMainnetReadiness,
  MAINNET_GATE_KEYS,
  MAINNET_READINESS,
} from "../config/mainnet-readiness.js";
import { MAINNET_NETWORK } from "../config/networks.js";
import { JGCNode } from "../network/node.js";
import { createNetworkGenesis } from "../config/networks.js";

describe("mainnet readiness guard", () => {
  test.each(["postQuantumSecurity", "paymentPrivacy", "usefulServices", "governance"])(
    "cannot launch with the product requirement %s incomplete or omitted", (key) => {
      const gates = Object.fromEntries(MAINNET_GATE_KEYS.map((gate) => [gate, true]));
      const record = { ...MAINNET_READINESS, status: "ready", gates };
      gates[key] = false;
      expect(() => assertMainnetLaunchAllowed(record)).toThrow(key);
      delete gates[key];
      expect(() => assertMainnetLaunchAllowed(record)).toThrow(/invalid mainnet readiness record/);
    },
  );
  test("the checked-in baseline is blocked and identifies every incomplete gate", () => {
    const result = evaluateMainnetReadiness(MAINNET_READINESS);

    expect(result.ready).toBe(false);
    expect(result.status).toBe("blocked");
    expect(MAINNET_READINESS.gates.peerAuthentication).toBe(true);
    expect(MAINNET_READINESS.gates.deterministicConsensus).toBe(true);
    expect(result.missingGates).toEqual(MAINNET_GATE_KEYS.filter(key => key !== "peerAuthentication" && key !== "deterministicConsensus"));
  });

  test("the default launch guard fails closed", () => {
    expect(() => assertMainnetLaunchAllowed()).toThrow(/mainnet launch is blocked/);
  });

  test("rejects a readiness record for another network", () => {
    expect(() => evaluateMainnetReadiness({
      ...MAINNET_READINESS,
      network: { ...MAINNET_NETWORK, proofMode: "simnet-receipts-v1" },
    })).toThrow(/does not match the compiled network identity/);
  });

  test("requires ready status even when every gate is true", () => {
    const gates = Object.fromEntries(MAINNET_GATE_KEYS.map((key) => [key, true]));
    const candidate = {
      ...MAINNET_READINESS,
      status: "candidate" as const,
      gates,
    };

    const result = evaluateMainnetReadiness(candidate);
    expect(result.ready).toBe(false);
    expect(result.missingGates).toEqual([]);
    expect(() => assertMainnetLaunchAllowed(candidate)).toThrow(/status is not ready/);
  });

  test("keeps compiled gates immutable and the actual runtime unavailable", () => {
    expect(Object.isFrozen(MAINNET_READINESS.gates)).toBe(true);
    expect(Object.isFrozen(MAINNET_READINESS.network)).toBe(true);
    expect(Object.isFrozen(MAINNET_GATE_KEYS)).toBe(true);
    expect(() => assertMainnetRuntimeAllowed()).toThrow(/mainnet launch is blocked/);
  });

  test("prevents a mainnet-configured node from bypassing the launch guard", () => {
    expect(() => new JGCNode({
      listenPort: 0,
      rpcPort: 0,
      networkMagic: MAINNET_NETWORK.networkMagic,
      maxPeers: 8,
      enableBroker: false,
      junctionGeneratorMode: false,
      chainId: MAINNET_NETWORK.chainId,
      consensusVersion: MAINNET_NETWORK.consensusVersion,
      proofMode: MAINNET_NETWORK.proofMode,
      requireNetworkIdentity: true,
    }, createNetworkGenesis(MAINNET_NETWORK))).toThrow(/mainnet launch is blocked/);
  });

  test("requires authenticated P2P mode on a ready mainnet configuration", () => {
    const gates = Object.fromEntries(MAINNET_GATE_KEYS.map((key) => [key, true]));
    const ready = { ...MAINNET_READINESS, status: "ready" as const, gates };
    expect(() => new JGCNode({
      listenPort: 0,
      rpcPort: 0,
      networkMagic: MAINNET_NETWORK.networkMagic,
      maxPeers: 8,
      enableBroker: false,
      junctionGeneratorMode: false,
      chainId: MAINNET_NETWORK.chainId,
      consensusVersion: MAINNET_NETWORK.consensusVersion,
      proofMode: MAINNET_NETWORK.proofMode,
      requireNetworkIdentity: true,
      requirePeerAuthentication: false,
      mainnetReadiness: ready,
    }, createNetworkGenesis(MAINNET_NETWORK))).toThrow(/authenticated P2P mode/);
  });

  test("a caller's complete readiness record cannot override a blocked node build", () => {
    const gates = Object.fromEntries(MAINNET_GATE_KEYS.map((key) => [key, true]));
    const ready = { ...MAINNET_READINESS, status: "ready" as const, gates };
    expect(() => new JGCNode({
      listenPort: 0, rpcPort: 0, networkMagic: MAINNET_NETWORK.networkMagic, maxPeers: 8,
      enableBroker: false, junctionGeneratorMode: false, chainId: MAINNET_NETWORK.chainId,
      consensusVersion: MAINNET_NETWORK.consensusVersion, proofMode: MAINNET_NETWORK.proofMode,
      requireNetworkIdentity: true, requirePeerAuthentication: true, mainnetReadiness: ready,
    }, createNetworkGenesis(MAINNET_NETWORK))).toThrow(/mainnet launch is blocked.*proofSystem/);
  });
});
