#!/usr/bin/env node
/**
 * Fail-closed mainnet launch gate.
 *
 * This is intentionally NOT an activator. It verifies a signed, release-specific
 * launch record, the signed gate evidence ledger, the reviewed proof registry,
 * the compiled chain identity and the readiness guard. It never starts a node,
 * never edits the readiness record and never marks a gate true. Value-bearing
 * activation additionally requires the reviewed operator runbook and a mainnet
 * node launcher, neither of which exists in this repository today.
 */
import { existsSync, readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const control = await import(new URL("../dist/config/mainnet-launch-control.js", import.meta.url));
const networks = await import(new URL("../dist/config/networks.js", import.meta.url));

function flag(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read a launch input as JSON. Check the policy, ledger, registry and record locally.");
  }
}

const defaultDir = resolve(packageRoot, "deploy", "selfhosted");
const policy = readJson(resolve(flag("--policy", resolve(defaultDir, "launch-policy.json"))));
const ledgerPath = resolve(flag("--ledger", resolve(defaultDir, "gate-evidence.json")));
const ledger = readJson(ledgerPath);
const proofRegistry = readJson(resolve(flag("--proof-registry", resolve(defaultDir, "proof-registry.json"))));
const launchRecord = readJson(resolve(flag("--record", resolve(defaultDir, "mainnet-launch-record.json"))));

// Read the operator-selected file independently of the path and digest in any evidence.
const artifactPath = flag("--artifact");
let artifactSha256;
let artifactError;
if (artifactPath) {
  try {
    const file = await open(resolve(artifactPath), "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size === 0) throw new Error("expected a nonempty regular file");
      const hash = createHash("sha256");
      for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
      artifactSha256 = hash.digest("hex");
    } finally {
      await file.close();
    }
  } catch {
    artifactError = "cannot read the supplied release artifact";
  }
}
const evaluation = await control.evaluateLaunchRequest({
  policy, launchRecord, ledger, proofRegistry, artifactSha256,
  evidenceRoot: resolve(flag("--evidence-root", dirname(ledgerPath))),
});
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  network: networks.MAINNET_NETWORK.chainId,
  ready: evaluation.ready,
  status: evaluation.status,
  launchAttempted: false,
  reasons: artifactError ? [...evaluation.reasons, artifactError] : evaluation.reasons,
  artifactSha256: artifactSha256 ?? null,
  signers: evaluation.signers,
  unsatisfiedGates: Object.values(evaluation.gates)
    .filter((gate) => !gate.evidenceSatisfied)
    .map((gate) => gate.gate),
  proofRegistry: evaluation.proofRegistry.status,
  builtInRegistry: evaluation.builtInProofRegistry.status,
  nextSteps: evaluation.ready
    ? ["All machine-checkable gates passed. A human-reviewed, signed activation runbook and a mainnet node launcher are still required; this tool does not start a network."]
    : [
      "Close each gate with the artifacts in docs/mainnet/GATE_CLOSURE_PROTOCOL.md.",
      "Recruit independent reviewers (docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md).",
      "Sign a release-specific launch record and re-run this command.",
    ],
};

console.log(JSON.stringify(report, null, 2));
if (process.argv.includes("--assert-blocked")) {
  process.exitCode = evaluation.ready ? 1 : 0;
} else if (!evaluation.ready) {
  process.exitCode = 1;
}
