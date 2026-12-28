#!/usr/bin/env node
/** Print the machine-readable mainnet gate and evidence status. Never mutates state. */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const control = await import(new URL("../dist/config/mainnet-launch-control.js", import.meta.url));
const readiness = await import(new URL("../dist/config/mainnet-readiness.js", import.meta.url));
const proof = await import(new URL("../dist/crypto/proof-registry.js", import.meta.url));
const networks = await import(new URL("../dist/config/networks.js", import.meta.url));

function flag(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(path) {
  if (!path || !existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read a gate input as JSON. Check the policy, ledger and registry locally.");
  }
}

const defaultDir = resolve(packageRoot, "deploy", "selfhosted");
const policyPath = resolve(flag("--policy", resolve(defaultDir, "launch-policy.json")));
const ledgerPath = resolve(flag("--ledger", resolve(defaultDir, "gate-evidence.json")));
const registryPath = resolve(flag("--proof-registry", resolve(defaultDir, "proof-registry.json")));

const policy = readJson(policyPath);
const ledger = readJson(ledgerPath);
const proofRegistry = readJson(registryPath);
const policyEval = control.evaluateLaunchPolicy(policy);
const ledgerEval = await control.evaluateGateLedger(ledger, policyEval, undefined, {
  evidenceRoot: resolve(flag("--evidence-root", dirname(ledgerPath))),
  proofRegistry,
});
const registryEval = proof.evaluateProofRegistryManifest(proofRegistry);
const builtIn = proof.evaluateBuiltInProofRegistry(proofRegistry);
const gates = Object.keys(control.GATE_EVIDENCE_REQUIREMENTS);

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  network: networks.MAINNET_NETWORK.chainId,
  ready: false,
  policy: { valid: policyEval.valid, reasons: policyEval.reasons, trustedKeys: policyEval.keyById.size },
  proofRegistry: { status: registryEval.status, reasons: registryEval.reasons, registrySha256: registryEval.registrySha256 },
  builtInRegistry: { status: builtIn.status, circuitCount: builtIn.circuitCount, reasons: builtIn.reasons.slice(0, 8) },
  ledgerSha256: ledgerEval.ledgerSha256,
  ledgerReasons: ledgerEval.reasons,
  minimumGateSignatures: control.MIN_GATE_SIGNATURES,
  baselineMissingGates: readiness.evaluateMainnetReadiness(readiness.MAINNET_READINESS).missingGates,
  gates: gates.map((gate) => ({
    gate,
    baselineGate: ledgerEval.gates[gate].baselineGate,
    evidenceSatisfied: ledgerEval.gates[gate].evidenceSatisfied,
    reasons: ledgerEval.gates[gate].reasons,
    owner: ledgerEval.gates[gate].requirement.owner,
    deliverable: ledgerEval.gates[gate].requirement.deliverable,
    requiredArtifacts: ledgerEval.gates[gate].requirement.requiredArtifacts,
    verificationCommands: ledgerEval.gates[gate].requirement.verificationCommands,
    missingTests: control.requiredTests(gate).filter(path => {
      const file = lstatSync(resolve(packageRoot, path), { throwIfNoEntry: false });
      return !file?.isFile() || !file.size;
    }),
    requiresIndependentReview: ledgerEval.gates[gate].requirement.requiresIndependentReview,
  })),
  launchIsValueBearing: true,
  note: "This is an evidence report. It cannot mark a gate true or activate mainnet.",
};

if (report.gates.some(g => g.evidenceSatisfied && g.missingTests.length)) {
  throw new Error("The checkout lacks required tests for an accepted gate.");
}
console.log(JSON.stringify(report, null, 2));
if (process.argv.includes("--check-snapshot")) {
  const published = readJson(resolve(packageRoot, "../../docs/mainnet/gate-status.json"));
  if (!published || !Number.isFinite(Date.parse(published.generatedAt)) || Date.parse(published.generatedAt) > Date.now()
      || !isDeepStrictEqual(published, { ...report, generatedAt: published.generatedAt })) {
    throw new Error("Published gate report differs from this build. Regenerate it with node scripts/gate-status.mjs.");
  }
  // These two engineering milestones predate the ledger. Neither counts as signed closure.
  const prior = new Set(["peerAuthentication", "deterministicConsensus"]);
  if (report.gates.some(g => g.baselineGate && !prior.has(g.gate) && !g.evidenceSatisfied)) {
    throw new Error("An engineering gate was enabled without verified evidence.");
  }
}
if (process.argv.includes("--strict") && !ledgerEval.satisfied) process.exitCode = 1;
