import { afterAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { createHash, generateKeyPairSync } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  evaluateGateLedger,
  evaluateLaunchPolicy,
  evaluateLaunchRequest,
  GATE_EVIDENCE_REQUIREMENTS,
  keyFingerprint,
  requiredTests,
  sha256Canonical,
  signPayload,
  type GateEvidencePayload,
  type LaunchPolicy,
  type MainnetLaunchPayload,
  type SignedEnvelope,
  type TrustedKey,
} from "../config/mainnet-launch-control.js";
import { getCumulativeSupply } from "../consensus/emission.js";
import { suiteDigest } from "../config/gate-ci.js";
import { GOVERNANCE_DRILL, rehearseGovernance, type Observation } from "../config/governance.js";
import { MAINNET_GATE_KEYS, MAINNET_READINESS, type MainnetGateKey } from "../config/mainnet-readiness.js";
import { MAINNET_NETWORK, networkGenesisHash } from "../config/networks.js";
import { evaluateProofRegistryManifest } from "../crypto/proof-registry.js";

const COMMIT = "a".repeat(40);
const NOW = Date.UTC(2027, 0, 25, 12, 0, 0);
const ciRun = "https://github.com/topnodrog/junctiongenerator/actions/runs/42/attempts/1";
const evidenceRoot = mkdtempSync(join(tmpdir(), "jg-gate-test-"));
afterAll(() => rmSync(evidenceRoot, { recursive: true, force: true }));
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

const SHA = hash("test-only archive");

interface TestKey extends TrustedKey { privateKeyPem: string }

function key(keyId: string, role: TrustedKey["role"]): TestKey {
  const pair = generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    keyId, role, publicKeyPem,
    fingerprint: keyFingerprint(publicKeyPem),
    privateKeyPem: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

const releaseA = key("release-a", "release-signer");
const releaseB = key("release-b", "release-signer");
const reviewer = key("external-reviewer", "independent-reviewer");
const secondReviewer = key("second-reviewer", "independent-reviewer");
const policy: LaunchPolicy = {
  schemaVersion: 1,
  network: MAINNET_NETWORK.chainId,
  threshold: 2,
  minIndependentReviewers: 1,
  trustedKeys: [releaseA, releaseB, reviewer, secondReviewer].map(
    ({ keyId, role, publicKeyPem, fingerprint }) => ({ keyId, role, publicKeyPem, fingerprint,
      organization: role === "release-signer" ? "test-project" : keyId })),
};

const g1 = "0x" + "a1".repeat(64);
const g2 = "0x" + "b2".repeat(128);

function proofRegistry() {
  return {
    schemaVersion: 1,
    network: {
      chainId: MAINNET_NETWORK.chainId,
      consensusVersion: MAINNET_NETWORK.consensusVersion,
      proofMode: MAINNET_NETWORK.proofMode,
    },
    ceremony: {
      id: "jgc-ceremony-2027-01", transcriptSha256: hash("proofSystem/ceremony-transcript"),
      participants: ["a", "b", "c"], completedAt: "2027-01-10T12:00:00Z",
    },
    review: {
      status: "no-unresolved-high-or-critical", reportSha256: hash("proofSystem/external-crypto-review"),
      reviewerKeyIds: [reviewer.keyId, "second-reviewer"],
      reviewedAt: "2027-01-20T12:00:00Z",
    },
    keys: [{
      circuitId: "CIRCUIT_AI_INFERENCE_V1", alpha: g1, beta: g2, gamma: g2, delta: g2,
      ic: [g1, g1, g1, g1], numPublicInputs: 3,
      minTFLOPSPerProof: 100, maxTFLOPSPerProof: 1_000_000, activeSinceHeight: 0,
    }],
  };
}

const context = { evidenceRoot, proofRegistry: proofRegistry() };
const repo = { full_name: "topnodrog/junctiongenerator" };
const run = { path: ".github/workflows/jgc-node-ci.yml", event: "push", id: 42, run_attempt: 1, head_sha: COMMIT,
  conclusion: "success", status: "completed", repository: repo, head_repository: repo };
const releaseRun = { ...run, id: 43, event: "workflow_dispatch", path: ".github/workflows/jgc-node-release.yml" };
const job = (run_id: number, name: string, os: string, ...steps: string[]) => ({
  run_id, name, labels: [os], run_attempt: 1, head_sha: COMMIT, status: "completed", conclusion: "success",
  steps: steps.map(name => ({ name, status: "completed", conclusion: "success" })),
});
const suiteList = [...new Set(MAINNET_GATE_KEYS.flatMap(requiredTests))];
const nodeJobsFor = (paths: string[]) => [
  ...[[20, "ubuntu-latest"], [20, "windows-latest"], [20, "macos-latest"],
    [22, "ubuntu-latest"], [24, "ubuntu-latest"]].map(([version, os]) =>
    job(42, "Node " + version + " / " + os, String(os), "Run all node suites", "Check suite coverage",
      "Consensus and genesis vectors / " + suiteDigest(paths))),
  job(42, "Rust/WASM verifier", "ubuntu-latest", "Strict proof admission and complete block validation"),
];
const nodeJobs = nodeJobsFor(suiteList);
function releaseJobs(digest?: string) {
  const fixture = rebuildFixture();
  digest ??= hash(SHA + "\n" + hash(fixture["release-manifest"]) + "\n" + hash(fixture.sbom) + "\n");
  return [
    ...["ubuntu-22.04", "ubuntu-24.04", "windows-latest"].map(os => job(43, "Clean runner build / " + os, os, "Generate the ZIP and dependency inventory")),
    job(43, "Compare independent runner archives and inventories", "ubuntu-24.04",
      "Compare every byte of both deliverables", "Rehearse the extracted runner / " + digest),
  ];
}
const jobList = (jobs: unknown[]) => Response.json({ total_count: jobs.length, jobs });
const treeUrl = "https://api.github.com/repos/topnodrog/junctiongenerator/git/trees/" + COMMIT + "?recursive=1";
const tree = suiteList.map(path => ({
  path: "packages/jgc-node/" + path, type: "blob", mode: "100644", size: 400,
}));
const fetchRun = jest.spyOn(globalThis, "fetch");
beforeEach(() => {
  fetchRun.mockReset().mockImplementation(async url => {
    if (url === treeUrl) return Response.json({ truncated: false, tree });
    const release = String(url).includes("/runs/43/");
    if (String(url).endsWith("/jobs")) return jobList(release ? releaseJobs() : nodeJobs);
    return Response.json(release ? releaseRun : run);
  });
});
afterAll(() => fetchRun.mockRestore());

// Disposable test inputs only. Never emitted by the rehearsal or production tools.
function soakFixture() {
  return {
    kind: "jgc-release-soak/v1", releaseCommit: COMMIT, headerClock: "wall",
    genesisHash: networkGenesisHash(MAINNET_NETWORK), proofMode: MAINNET_NETWORK.proofMode,
    acceleratedHosts: 2, acceleratedBlocks: 100000, elapsedMs: 72 * 3600000,
    checkpoints: [1, 2, 3, 4].map(i => ({
      at: new Date(Date.UTC(2026, 11, i)).toISOString(), hosts: 2, height: i * 144 - 1,
      hash: hash("test-only-" + i), supplyConserved: true,
    })),
  };
}

const hostA = key("host-a", "release-signer");
const hostB = key("host-b", "release-signer");

function drillFixture() {
  const s = soakFixture();
  const tip = (index: number, peers = 0) => {
    const { height, hash } = s.checkpoints[index];
    return { height, hash, peers };
  };
  const winner = hash("test-only winning block");
  return {
    kind: "jgc-soak-drills/v1", summarySha256: hash(JSON.stringify(s)),
    restart: tip(0), restore: tip(0),
    seedLoss: { isolated: tip(0), reconnected: tip(1, 1) },
    reorg: { height: 144, displaced: hash("test-only displaced block"), winner, replayed: winner, tip: tip(1) },
  };
}

function soakArtifacts(drills = JSON.stringify(drillFixture())) {
  const s = soakFixture();
  const summary = JSON.stringify(s);
  const inventory = JSON.stringify([hostA.publicKeyPem, hostB.publicKeyPem]);
  const payload = {
    kind: "jgc-soak-host/v1", summarySha256: hash(summary), inventorySha256: hash(inventory),
    drillsSha256: hash(drills), accelerated: { height: s.acceleratedBlocks, hash: hash("accelerated") },
    checkpoints: s.checkpoints.map(({ at, height, hash }, index) => ({
      at, height, hash, elapsedMs: index * 86400000, utxoAtoms: String(getCumulativeSupply(height + 1)), pendingAtoms: "0",
    })),
  };
  const logs = [hostA, hostB].map(host => signedRecord(payload, [{ ...host, keyId: host.fingerprint }]));
  return { "soak-evidence": summary, inventory, "soak-log": JSON.stringify(logs), "restore-drill-evidence": drills };
}

function rebuildFixture(manifestChange = {}, bomChange = {}, rebuildChange = {}): Record<string, string> {
  const file = { path: "dist/node.js", sha256: hash("test-only node") };
  const manifest = JSON.stringify({
    manifestVersion: 2, commit: COMMIT, network: MAINNET_NETWORK.chainId,
    genesisHash: networkGenesisHash(MAINNET_NETWORK), proofMode: MAINNET_NETWORK.proofMode,
    bootstrap: "operator-supplied", files: [file], fileCount: 1,
    treeSha256: hash(file.sha256 + "  " + file.path + "\n"), ...manifestChange,
  });
  const sbom = JSON.stringify({
    bomFormat: "CycloneDX", components: [{ name: "fixture" }],
    metadata: { component: { properties: [
      { name: "jgc:release:commit", value: COMMIT },
      { name: "jgc:release:manifest:sha256", value: hash(manifest) },
    ] } }, ...bomChange,
  });
  const builds = [reviewer, secondReviewer].map(key => ({
    reviewerKeyId: key.keyId, artifactSha256: SHA, manifestSha256: hash(manifest), sbomSha256: hash(sbom),
  }));
  return {
    "release-archive": "test-only archive", "release-manifest": manifest, sbom,
    "independent-rebuild-attestation": JSON.stringify({
      kind: "jgc-independent-rebuild/v1", releaseCommit: COMMIT, builds, ...rebuildChange,
    }),
  };
}

const successor = key(releaseA.keyId, "release-signer");

function governanceFixture(bindRelease = true, trust = policy) {
  const release = { commit: COMMIT, specSha256: hash("governance/governance-spec"), testsSha256: hash("governance/governance-tests") };
  const limits = { totalUnits: 9, perJobUnits: 6, delayBlocks: 4 };
  const drill = rehearseGovernance({ policy: trust, ...limits, ...(bindRelease ? { release } : {}) }, "new");
  const history: Observation[] = [];
  function step(height: number, action: object, ...signers: TestKey[]) {
    if (trust.minIndependentReviewers === 2) signers.push(secondReviewer);
    const payload = { kind: GOVERNANCE_DRILL, schemaVersion: 1, previous: drill.status().checkpoint, height, action };
    const entry = { height, signed: canonicalJson(signedRecord(payload, signers)) };
    history.push(entry);
    return drill.review(entry).checkpoint;
  }
  const version = MAINNET_NETWORK.consensusVersion + 1;
  step(1, { type: "allocate", job: hash("first"), units: 6 }, releaseA, reviewer);
  step(2, { type: "schedule", version, artifact: hash("cancelled") }, releaseA, reviewer);
  step(3, { type: "pause" }, releaseB, reviewer);
  const recoveryCheckpoint = step(4, { type: "rotate", keyId: releaseA.keyId, publicKeyPem: successor.publicKeyPem },
    releaseB, reviewer, successor);
  step(5, { type: "resume" }, successor, reviewer);
  step(6, { type: "allocate", job: hash("second"), units: 3 }, successor, reviewer);
  step(7, { type: "schedule", version, artifact: hash("replacement") }, successor, reviewer);
  const checkpoint = step(11, { type: "activate", artifact: hash("replacement") }, successor, reviewer);
  return { kind: "jgc-governance-recovery/v1", ...limits, release, history, recoveryCheckpoint, checkpoint };
}

function evidenceRecord(gate: MainnetGateKey, trust = policy): SignedEnvelope<GateEvidencePayload> {
  const requirement = GATE_EVIDENCE_REQUIREMENTS[gate];
  const rebuild = gate === "reproducibleArtifacts" ? rebuildFixture() : undefined;
  const soak: Record<string, string> = gate === "soloSoak" ? soakArtifacts() : {};
  const signers = gate === "proofSystem" || rebuild ? [reviewer, secondReviewer]
    : requirement.requiresIndependentReview ? [reviewer, releaseA] : [releaseA, releaseB];
  mkdirSync(join(evidenceRoot, gate), { recursive: true });
  const artifacts = requirement.requiredArtifacts.map(kind => {
    const path = gate + "/" + kind;
    const body = rebuild ? rebuild[kind] : kind === "proof-registry" ? JSON.stringify(proofRegistry())
      : kind === "recovery-drill-evidence" ? JSON.stringify(governanceFixture(true, trust)) : soak[kind] ?? path;
    writeFileSync(join(evidenceRoot, path), body);
    return { kind, path, sha256: hash(body) };
  });
  const payload: GateEvidencePayload = {
    schemaVersion: 1,
    kind: "jgc-gate-evidence",
    gate,
    status: "satisfied",
    releaseCommit: COMMIT,
    summary: requirement.summary,
    artifacts,
    ciRun: rebuild ? ciRun.replace("/42/", "/43/") : ciRun,
    verificationCommands: [...requirement.verificationCommands],
    ...(requirement.requiresIndependentReview ? {
      externalReview: {
        reportSha256: artifacts.find(a => a.kind.startsWith("external-") || a.kind === "independent-rebuild-attestation")!.sha256,
        reviewerKeyIds: signers.filter(s => s.role === "independent-reviewer").map(s => s.keyId),
        findings: "none-high-or-critical" as const,
      },
    } : {}),
  };
  return signedRecord(payload, signers);
}

function ledger(records = MAINNET_GATE_KEYS.map(gate => evidenceRecord(gate))) {
  return { schemaVersion: 1 as const, releaseCommit: COMMIT, records };
}

function launchPayload(ledgerSha256: string): MainnetLaunchPayload {
  const registry = evaluateProofRegistryManifest(proofRegistry());
  return {
    schemaVersion: 1,
    kind: "jgc-mainnet-launch-record",
    network: {
      chainId: MAINNET_NETWORK.chainId,
      consensusVersion: MAINNET_NETWORK.consensusVersion,
      proofMode: MAINNET_NETWORK.proofMode,
      genesisHash: networkGenesisHash(MAINNET_NETWORK),
    },
    releaseCommit: COMMIT,
    artifactSha256: SHA,
    proofRegistrySha256: registry.registrySha256!,
    ledgerSha256,
    readiness: {
      ...MAINNET_READINESS,
      status: "ready",
      gates: Object.fromEntries(MAINNET_GATE_KEYS.map((gate) => [gate, true])) as unknown as typeof MAINNET_READINESS.gates,
    },
    issuedAt: new Date(NOW - 86_400_000).toISOString(),
    expiresAt: new Date(NOW + 86_400_000).toISOString(),
    activation: { valueBearing: true, earliestActivationHeight: 1 },
  };
}

function signedRecord<T>(payload: T, signers: TestKey[] = [releaseA, reviewer]) {
  return {
    payload,
    signatures: signers.map((signer) => signPayload(payload, signer.privateKeyPem, signer.keyId)),
  };
}

function validRequest(trust = policy) {
  const ledgerValue = ledger(MAINNET_GATE_KEYS.map(gate => evidenceRecord(gate, trust)));
  const ledgerSha256 = sha256Canonical(ledgerValue);
  const record = signedRecord(launchPayload(ledgerSha256));
  return { ...context, policy: trust, launchRecord: record, ledger: ledgerValue, artifactSha256: SHA, now: NOW };
}

describe("gate closure and signed launch control", () => {
  it("has a concrete evidence contract for all twelve gates", async () => {
    expect(Object.keys(GATE_EVIDENCE_REQUIREMENTS).sort()).toEqual([...MAINNET_GATE_KEYS].sort());
    for (const gate of MAINNET_GATE_KEYS) {
      const requirement = GATE_EVIDENCE_REQUIREMENTS[gate];
      expect(requirement.requiredArtifacts.length).toBeGreaterThan(0);
      expect(requirement.verificationCommands.length).toBeGreaterThan(0);
      expect(requirement.deliverable.length).toBeGreaterThan(10);
    }
  });

  it("fails closed with an empty policy, empty ledger, and no launch record", async () => {
    const emptyPolicy: LaunchPolicy = { ...policy, trustedKeys: [] };
    const result = await evaluateLaunchRequest({
      policy: emptyPolicy, launchRecord: null, ledger: ledger([]), proofRegistry: null, now: NOW,
    });
    expect(result.ready).toBe(false);
    expect(result.status).toBe("blocked");
    expect(result.reasons.join(" ")).toMatch(/no signed, release-specific mainnet launch record/);
    expect(result.reasons.join(" ")).toMatch(/threshold exceeds the number of trusted keys/);
    expect(result.proofRegistry.status).toBe("blocked");
    expect(result.builtInProofRegistry.status).toBe("placeholder");
    expect(Object.values(result.gates).every((gate) => !gate.evidenceSatisfied)).toBe(true);
  });

  it("accepts signed evidence while the compiled baseline and installed proof keys still block launch", async () => {
    const result = await evaluateLaunchRequest(validRequest());
    expect(result.reasons).toEqual([
      expect.stringMatching(/^compiled readiness: mainnet launch is blocked.*proofSystem/),
      "compiled proof registry is placeholder",
    ]);
    expect(result.ready).toBe(false);
    expect(result.status).toBe("blocked");
    expect(result.signers).toEqual(["release-a", "external-reviewer"]);
    expect(result.proofRegistry.status).toBe("reviewed");
    expect(result.builtInProofRegistry.status).toBe("placeholder");
    expect((await evaluateGateLedger(ledger(), evaluateLaunchPolicy(policy), COMMIT, context)).satisfied).toBe(true);
    expect(Object.values(result.gates).every((gate) => gate.evidenceSatisfied)).toBe(true);
  });

  it("requires the configured number of independent launch signers even when the total threshold is met", async () => {
    const original = await evaluateLaunchRequest(validRequest());
    const twoReviewerPolicy = { ...policy, minIndependentReviewers: 2 };
    const request = validRequest(twoReviewerPolicy);
    const insufficient = await evaluateLaunchRequest(request);
    expect(insufficient.gates.governance.evidenceSatisfied).toBe(true);
    expect(insufficient.ready).toBe(false);
    expect(insufficient.reasons).toContain("expected 2 independent reviewer signatures, received 1");

    const launchRecord = signedRecord(request.launchRecord.payload, [releaseA, reviewer, secondReviewer]);
    const satisfied = await evaluateLaunchRequest({ ...request, launchRecord });
    expect(satisfied.gates.governance.evidenceSatisfied).toBe(true);
    expect(satisfied.signers).toEqual([releaseA.keyId, reviewer.keyId, secondReviewer.keyId]);
    expect(satisfied.reasons).toEqual(original.reasons);
  });

  it("rejects a policy whose independent quorum exceeds its reviewer pool", async () => {
    const invalid = evaluateLaunchPolicy({ ...policy, minIndependentReviewers: 3 });
    expect(invalid.valid).toBe(false);
    expect(invalid.reasons).toContain("launch policy requires more independent reviewers than it trusts");
    const result = await evaluateGateLedger(ledger(), invalid);
    expect(result.satisfied).toBe(false);
    expect(Object.values(result.gates).every((gate) => !gate.evidenceSatisfied)).toBe(true);
  });

  it("does not accept an opaque file as recovery evidence even with a matching digest and signatures", async () => {
    const { payload } = evidenceRecord("governance");
    const artifacts = payload.artifacts.map(a => {
      if (a.kind !== "recovery-drill-evidence") return a;
      writeFileSync(join(evidenceRoot, a.path), "completed");
      return { ...a, sha256: hash("completed") };
    });
    const data = ledger([signedRecord({ ...payload, artifacts })]);
    const result = await evaluateGateLedger(data, evaluateLaunchPolicy(policy), COMMIT, context);
    expect(result.gates.governance.evidenceSatisfied).toBe(false);
  });

  it("replays the signed recovery under the enrolled policy and binds both checkpoints to the release files", async () => {
    const { payload } = evidenceRecord("governance");
    const check = async (file: unknown, trust = policy, replace?: string) => {
      const artifacts = payload.artifacts.map(a => {
        const bytes = a.kind === "recovery-drill-evidence" ? JSON.stringify(file) : a.path + (a.kind === replace ? "-changed" : "");
        writeFileSync(join(evidenceRoot, a.path), bytes);
        return { ...a, sha256: hash(bytes) };
      });
      const data = ledger([signedRecord({ ...payload, artifacts })]);
      const result = await evaluateGateLedger(data, evaluateLaunchPolicy(trust), COMMIT, context);
      return result.gates.governance;
    };
    const valid = governanceFixture();
    const { history, release } = valid;
    for (const change of [
      governanceFixture(false), { kind: "example" }, { host: "private" }, { policy }, { delayBlocks: 1 },
      { totalUnits: 30 }, { checkpoint: SHA }, { recoveryCheckpoint: SHA },
      { recoveryCheckpoint: JSON.parse(history[3].signed).payload.previous },
      { release: { ...release, commit: "f".repeat(40) } },
      { history: history.slice(0, -1), checkpoint: JSON.parse(history.at(-1)!.signed).payload.previous },
      { history: history.map((e, i) => i === 5 ? { ...e, height: 7 } : e) },
      { history: history.map((e, i) => i === 2 ? { ...e, source: "private" } : e) },
    ]) {
      expect((await check({ ...valid, ...change })).evidenceSatisfied).toBe(false);
    }
    for (const kind of ["governance-spec", "governance-tests"]) {
      expect((await check(valid, policy, kind)).evidenceSatisfied).toBe(false);
    }
    expect((await check(valid, { ...policy, threshold: 3 })).evidenceSatisfied).toBe(false);
    expect((await check(valid, { ...policy, minIndependentReviewers: 2 })).evidenceSatisfied).toBe(false);
    expect((await check(valid)).evidenceSatisfied).toBe(true);
  });

  it("counts only named independent reviewers who signed the gate evidence", async () => {
    const trust = evaluateLaunchPolicy(policy);
    const record = evidenceRecord("governance");
    const payload = {
      ...record.payload,
      externalReview: { ...record.payload.externalReview!, reviewerKeyIds: [reviewer.keyId, secondReviewer.keyId] },
    };
    const partial = signedRecord(payload, [reviewer, releaseA]);
    const rejected = (await evaluateGateLedger(ledger([partial]), trust, COMMIT, context)).gates.governance;
    expect(rejected.evidenceSatisfied).toBe(false);
    expect(rejected.reasons).toContain("each named reviewer must provide a valid independent reviewer signature");

    const complete = signedRecord(payload, [reviewer, secondReviewer]);
    expect((await evaluateGateLedger(ledger([complete]), trust, COMMIT, context)).gates.governance.evidenceSatisfied).toBe(true);
    const duplicate = signedRecord({
      ...payload, externalReview: { ...payload.externalReview, reviewerKeyIds: [reviewer.keyId, reviewer.keyId] },
    }, [reviewer]);
    expect((await evaluateGateLedger(ledger([duplicate]), trust)).gates.governance.reasons)
      .toContain("independent review attestation lists a reviewer more than once");
  });

  it("checks each signed gate against its ledger commit without a separate launch record", async () => {
    const records = MAINNET_GATE_KEYS.map(gate => evidenceRecord(gate));
    const trust = evaluateLaunchPolicy(policy);
    expect((await evaluateGateLedger(ledger(records), trust, undefined, context)).satisfied).toBe(true);
    const changed = records.map((record) => record.payload.gate === "governance"
      ? signedRecord({ ...record.payload, releaseCommit: "c".repeat(40) }, [reviewer]) : record);
    const result = await evaluateGateLedger(ledger(changed), trust, undefined, context);
    expect(result.satisfied).toBe(false);
    expect(result.gates.governance.reasons).toContain("evidence is not bound to this release commit");
    expect(result.gates.proofSystem.evidenceSatisfied).toBe(true);
  });

  it("reads the signed files and rejects missing, changed, empty or reused bytes", async () => {
    const trust = evaluateLaunchPolicy(policy);
    const { payload } = evidenceRecord("peerAuthentication");
    const [first, second] = payload.artifacts;
    const check = async (artifacts = payload.artifacts) =>
      (await evaluateGateLedger(ledger([signedRecord({ ...payload, artifacts })]), trust, COMMIT, context)).gates.peerAuthentication;
    expect((await check()).evidenceSatisfied).toBe(true);
    expect((await check([first, first, second])).evidenceSatisfied).toBe(false);
    expect((await check([first, { ...first, kind: second.kind }])).reasons.join()).toContain("reuse");
    expect((await check([{ ...first, path: "missing" }, second])).evidenceSatisfied).toBe(false);
    writeFileSync(join(evidenceRoot, first.path), "modified");
    expect((await check()).reasons.join()).toContain("SHA-256");
    writeFileSync(join(evidenceRoot, first.path), "");
    expect((await check([{ ...first, sha256: hash("") }, second])).evidenceSatisfied).toBe(false);
    expect((await evaluateGateLedger(ledger(), trust, COMMIT, { ...context, evidenceRoot: undefined })).satisfied).toBe(false);
  });

  it("rejects signed absolute paths, traversal, device names and linked directories", async () => {
    const { payload } = evidenceRecord("deterministicConsensus");
    const [first, second] = payload.artifacts;
    symlinkSync(join(evidenceRoot, payload.gate), join(evidenceRoot, "linked"), "junction");
    for (const path of [join(evidenceRoot, first.path), "../" + first.path, "./" + first.path,
      "linked/" + first.kind, "C:\\temp\\x", "CON", "file:stream", "foo//x", "CON.log"]) {
      const record = signedRecord({ ...payload, artifacts: [{ ...first, path }, second] });
      const result = await evaluateGateLedger(ledger([record]), evaluateLaunchPolicy(policy), COMMIT, context);
      expect(result.gates.deterministicConsensus.evidenceSatisfied).toBe(false);
    }
  });

  it("rejects a hard-linked file before looking up the public run", async () => {
    const record = evidenceRecord("deterministicConsensus");
    const link = join(evidenceRoot, "also-linked");
    linkSync(join(evidenceRoot, record.payload.artifacts[0].path), link);
    try {
      const result = await evaluateGateLedger(ledger([record]), evaluateLaunchPolicy(policy), COMMIT, context);
      expect(result.gates.deterministicConsensus.evidenceSatisfied).toBe(false);
      expect(fetchRun).not.toHaveBeenCalled();
    } finally { rmSync(link); }
  });

  it("never displays accepted evidence for a malformed or duplicated ledger", async () => {
    const record = evidenceRecord("peerAuthentication");
    for (const bad of [ledger([record, record]), { ...ledger([record]), schemaVersion: 0 },
      { ...ledger([record]), releaseCommit: "0".repeat(40) }, ledger([record, null!])]) {
      const result = await evaluateGateLedger(bad, evaluateLaunchPolicy(policy), undefined, context);
      expect(Object.values(result.gates).some(g => g.evidenceSatisfied)).toBe(false);
    }
  });

  it("binds the actual registry to its transcript, report and both signers", async () => {
    const { payload } = evidenceRecord("proofSystem");
    const trust = evaluateLaunchPolicy(policy);
    const check = async (p: GateEvidencePayload, registry = proofRegistry()) =>
      (await evaluateGateLedger(ledger([signedRecord(p, [reviewer, secondReviewer])]), trust, COMMIT,
        { ...context, proofRegistry: registry })).gates.proofSystem;
    expect((await check(payload)).evidenceSatisfied).toBe(true);
    const other = proofRegistry();
    other.ceremony.id = "another-ceremony";
    expect((await check(payload, other)).evidenceSatisfied).toBe(false);
    expect((await check({ ...payload, externalReview: { ...payload.externalReview!, reportSha256: SHA } }))
      .reasons.join()).toContain("review digest");
    expect((await check({ ...payload, externalReview: { ...payload.externalReview!, reviewerKeyIds: [reviewer.keyId] } }))
      .evidenceSatisfied).toBe(false);
    const transcript = payload.artifacts.find(a => a.kind === "ceremony-transcript")!;
    writeFileSync(join(evidenceRoot, transcript.path), "unrelated transcript");
    const artifacts = payload.artifacts.map(a => a === transcript ? { ...a, sha256: hash("unrelated transcript") } : a);
    expect((await check({ ...payload, artifacts })).reasons.join()).toContain("transcript");
  });

  it("requires the exact successful CI attempt, deduplicates lookups and ignores untrusted URLs", async () => {
    const trust = evaluateLaunchPolicy(policy);
    const data = ledger([evidenceRecord("deterministicConsensus"), evidenceRecord("governance")]);
    const changed = { ...data.records[0].payload, ciRun: "https://example.org/attempts/1" };
    await evaluateGateLedger(ledger([signedRecord(changed)]), trust, COMMIT, context);
    await evaluateGateLedger(data, evaluateLaunchPolicy(null), COMMIT, context);
    await evaluateGateLedger(ledger([{ ...data.records[0], signatures: [] }]), trust, COMMIT, context);
    expect(fetchRun).not.toHaveBeenCalled();
    const checkCI = async () => (await evaluateGateLedger(data, trust, COMMIT, context)).gates.governance.evidenceSatisfied;
    expect(await checkCI()).toBe(true);
    expect(fetchRun).toHaveBeenCalledTimes(3);
    expect(fetchRun.mock.calls[0][0]).toBe("https://api.github.com/repos/topnodrog/junctiongenerator/actions/runs/42/attempts/1");
    expect(fetchRun.mock.calls[1][0]).toBe(fetchRun.mock.calls[0][0] + "/jobs");
    expect(fetchRun.mock.calls[2][0]).toBe(treeUrl);
    for (const fields of [{ id: 41 }, { run_attempt: 2 }, { head_sha: "c".repeat(40) },
      { event: "pull_request" }, { event: "pull_request_target" }, { conclusion: "failure" }, { head_repository: { full_name: "other/project" } }]) {
      fetchRun.mockResolvedValueOnce(Response.json({ ...run, ...fields }));
      expect(await checkCI()).toBe(false);
    }
    fetchRun.mockRejectedValueOnce(new Error("offline"));
    expect(await checkCI()).toBe(false);
  });

  it("rejects a green workflow with missing, skipped, mixed or incomplete jobs", async () => {
    const data = ledger([evidenceRecord("deterministicConsensus")]);
    const check = async () => (await evaluateGateLedger(data, evaluateLaunchPolicy(policy), COMMIT, context))
      .gates.deterministicConsensus.evidenceSatisfied;
    const [linux, ...rest] = nodeJobs;
    for (const change of [{ run_id: 8 }, { run_attempt: 2 }, { head_sha: "d".repeat(40) }, { status: "queued" },
      { conclusion: "skipped" }, { labels: ["windows-latest"] }, { steps: [] },
      { steps: linux.steps.map(step => ({ ...step, conclusion: "skipped" })) },
      { steps: linux.steps.filter(step => step.name !== "Check suite coverage") },
      { steps: [...linux.steps, linux.steps[0]] },
      { steps: nodeJobsFor(suiteList.slice(1))[0].steps }]) {
      fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(jobList([{ ...linux, ...change }, ...rest]));
      expect(await check()).toBe(false);
    }
    for (const history of [jobList(nodeJobs.slice(0, 3)), jobList([...nodeJobs, linux]),
      jobList(nodeJobs.filter(j => !j.name.startsWith("Node 24 /"))), Response.json({ total_count: 55, jobs: nodeJobs }),
      Response.json({}, { status: 404 })]) {
      fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(history);
      expect(await check()).toBe(false);
    }
    expect(await check()).toBe(true);
  });

  it("requires the named test files at the signed commit even for a successful workflow", async () => {
    const data = ledger([evidenceRecord("governance"), evidenceRecord("paymentPrivacy")]);
    const check = async () => (await evaluateGateLedger(data, evaluateLaunchPolicy(policy), COMMIT, context)).gates;
    const name = "packages/jgc-node/src/tests/governance.test.ts";
    const good = { path: name, type: "blob", mode: "100644", size: 400 };
    for (const result of [{ truncated: true, tree }, {}, { truncated: false, tree: [] },
      { truncated: false, tree: [{ ...good, size: 0 }] }, { truncated: false, tree: [{ ...good, mode: "120000" }] },
      { truncated: false, tree: [{ ...good, path: name + ".bak" }] }]) {
      fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(jobList(nodeJobs)).mockResolvedValueOnce(Response.json(result));
      expect((await check()).governance.evidenceSatisfied).toBe(false);
    }
    fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(jobList(nodeJobs)).mockRejectedValueOnce(Error("offline"));
    expect((await check()).governance.evidenceSatisfied).toBe(false);
    fetchRun.mockResolvedValueOnce(Response.json({ ...run, path: ".github/workflows/website-ci.yml" }));
    expect((await check()).governance.evidenceSatisfied).toBe(false);
    const partial = suiteList.filter(path => !path.endsWith("shielded-payments.test.ts"));
    fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(jobList(nodeJobsFor(partial)))
      .mockResolvedValueOnce(Response.json({ truncated: false, tree: tree.filter(f => !f.path.endsWith("shielded-payments.test.ts")) }));
    const result = await check();
    expect(result.paymentPrivacy.evidenceSatisfied).toBe(false);
    expect(result.governance.evidenceSatisfied).toBe(true);
  });

  it("rejects a partial suite list even when all three systems agree, and a release build without test results", async () => {
    const { payload } = evidenceRecord("peerAuthentication");
    const check = async (p: GateEvidencePayload) =>
      (await evaluateGateLedger(ledger([signedRecord(p)]), evaluateLaunchPolicy(policy), COMMIT, context)).gates.peerAuthentication;
    fetchRun.mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(jobList(nodeJobsFor(suiteList.slice(1))));
    expect((await check(payload)).reasons).toContain("executed suites differ from the release commit");
    expect((await check({ ...payload, ciRun: ciRun.replace("/42/", "/43/") })).evidenceSatisfied).toBe(false);
    expect((await check(payload)).evidenceSatisfied).toBe(true);
  });

  it("binds two independent rebuilds to mainnet, the exact bytes, inventory and release workflow", async () => {
    const trust = evaluateLaunchPolicy(policy);
    const { payload } = evidenceRecord("reproducibleArtifacts");
    async function check(files: Record<string, string>, signers = [reviewer, secondReviewer]) {
      const artifacts = payload.artifacts.map(({ path, kind }) => {
        writeFileSync(join(evidenceRoot, path), files[kind]);
        return { kind, path, sha256: hash(files[kind]) };
      });
      const externalReview = { ...payload.externalReview!,
        reportSha256: artifacts.find(a => a.kind === "independent-rebuild-attestation")!.sha256 };
      const data = ledger([signedRecord({ ...payload, artifacts, externalReview }, signers)]);
      return (await evaluateGateLedger(data, trust, COMMIT, context)).gates.reproducibleArtifacts.evidenceSatisfied;
    }
    const files = rebuildFixture();
    const { builds } = JSON.parse(files["independent-rebuild-attestation"]);
    for (const change of [{ manifestVersion: 1 }, { network: "jgtc-testnet-v2" }, { proofMode: "simnet-receipts-v1" }, { commit: "e".repeat(40) },
      { genesisHash: SHA }, { fileCount: 0 }, { treeSha256: SHA }, { seeds: [] }]) {
      expect(await check(rebuildFixture(change))).toBe(false);
    }
    for (const bom of [{ components: [] }, { metadata: {} }, { bomFormat: "other" }]) {
      expect(await check(rebuildFixture({}, bom))).toBe(false);
    }
    for (const change of [{ releaseCommit: "e".repeat(40) }, { builds: builds.slice(1) },
      { builds: [builds[0], builds[0]] }, { builds: [builds[0], { ...builds[1], reviewerKeyId: releaseA.keyId }] },
      { builds: [builds[0], { ...builds[1], sbomSha256: SHA }] }]) {
      expect(await check(rebuildFixture({}, {}, change))).toBe(false);
    }
    expect(await check({ ...files, "release-archive": "different archive" })).toBe(false);
    expect(await check(files, [releaseA, releaseB])).toBe(false);
    expect(fetchRun).not.toHaveBeenCalled();
    fetchRun.mockResolvedValueOnce(Response.json({ ...run, path: ".github/workflows/website-ci.yml" }));
    expect(await check(files)).toBe(false);
    const complete = releaseJobs();
    const missingOne = complete.map((_, i) => complete.filter((_, j) => i !== j));
    const skipped = complete.map(j => j.labels.includes("windows-latest") ? { ...j, conclusion: "skipped" } : j);
    for (const jobs of [releaseJobs(SHA), ...missingOne, skipped]) {
      fetchRun.mockResolvedValueOnce(Response.json(releaseRun)).mockResolvedValueOnce(jobList(jobs));
      expect(await check(files)).toBe(false);
    }
    expect(await check(files)).toBe(true);
  });

  it("rejects signed single-host, synthetic, short and nonconserving soak reports", async () => {
    const { payload } = evidenceRecord("soloSoak");
    const archive = payload.artifacts.find(a => a.kind === "soak-evidence")!;
    const sample = soakFixture();
    for (const change of [{ kind: "jgc-solo-soak/v2" }, { acceleratedHosts: 1 }, { headerClock: "synthetic" },
      { releaseCommit: "d".repeat(40) }, { genesisHash: SHA }, { elapsedMs: sample.elapsedMs - 1 },
      { checkpoints: sample.checkpoints.slice(1) }, { checkpoints: sample.checkpoints.map(p => ({ ...p, hosts: 1 })) },
      { checkpoints: sample.checkpoints.map(p => ({ ...p, supplyConserved: false })) },
      { checkpoints: sample.checkpoints.map(p => ({ ...p, height: p.height + 1 })) },
      { checkpoints: sample.checkpoints.map(p => ({ ...p, height: p.height * 2 + 1 })) },
      { checkpoints: sample.checkpoints.map(p => ({ ...p, hash: SHA })) }]) {
      const body = JSON.stringify({ ...sample, ...change });
      writeFileSync(join(evidenceRoot, archive.path), body);
      const artifacts = payload.artifacts.map(a => a === archive ? { ...a, sha256: hash(body) } : a);
      const record = signedRecord({ ...payload, artifacts });
      const result = await evaluateGateLedger(ledger([record]), evaluateLaunchPolicy(policy), COMMIT, context);
      expect(result.gates.soloSoak.reasons.join()).toContain("72 measured hours");
    }
  });

  async function acceptsSoak(payload: GateEvidencePayload, data: Record<string, string>) {
    const artifacts = payload.artifacts.map(a => {
      if (!data[a.kind]) return a;
      writeFileSync(join(evidenceRoot, a.path), data[a.kind]);
      return { ...a, sha256: hash(data[a.kind]) };
    });
    const record = signedRecord({ ...payload, artifacts });
    return (await evaluateGateLedger(ledger([record]), evaluateLaunchPolicy(policy), COMMIT, context))
      .gates.soloSoak.evidenceSatisfied;
  }

  it("checks the recovery observations even when both hosts sign the changed drill file", async () => {
    const { payload } = evidenceRecord("soloSoak");
    const accepts = (text: string) => acceptsSoak(payload, soakArtifacts(text));
    const d = drillFixture();
    const { restart, restore, seedLoss, reorg } = d;
    expect(await accepts("test-only restore and failure drills")).toBe(false);
    for (const change of [
      { kind: "other" }, { summarySha256: SHA }, { hostname: "private" }, { restart: null },
      { restart: { ...restart, peers: 1 } }, { restore: { ...restore, hash: SHA } },
      { restore: { ...restore, address: "private" } },
      { seedLoss: { ...seedLoss, isolated: { ...seedLoss.isolated, peers: 1 } } },
      { seedLoss: { ...seedLoss, reconnected: { ...restart, peers: 1 } } },
      { seedLoss: { ...seedLoss, reconnected: reorg.tip } },
      { reorg: { ...reorg, displaced: reorg.winner } }, { reorg: { ...reorg, replayed: SHA } },
      { reorg: { ...reorg, displaced: restart.hash } },
      { reorg: { ...reorg, winner: restart.hash, replayed: restart.hash } },
      { reorg: { ...reorg, height: reorg.tip.height + 1 } }, { reorg: { ...reorg, height: reorg.tip.height } },
      { reorg: { ...reorg, tip: { ...reorg.tip, hash: restart.hash } } },
    ]) expect(await accepts(JSON.stringify({ ...d, ...change }))).toBe(false);
    expect(fetchRun).not.toHaveBeenCalled();
    expect(await accepts(JSON.stringify(d))).toBe(true);
    const { height, hash: winner } = reorg.tip;
    expect(await accepts(JSON.stringify({ ...d, reorg: { ...reorg, height, winner, replayed: winner } }))).toBe(true);
  });

  it("requires matching, private observations signed by distinct run keys and bound to the actual files", async () => {
    const { payload } = evidenceRecord("soloSoak");
    const files = soakArtifacts();
    const [first, second] = JSON.parse(files["soak-log"]);
    const original = second.payload;
    const check = (logs: unknown[], changes = {}) =>
      acceptsSoak(payload, { ...files, "soak-log": JSON.stringify(logs), ...changes });
    const signed = (changes: object) => signedRecord({ ...original, ...changes }, [{ ...hostB, keyId: hostB.fingerprint }]);
    expect(await check([first, second])).toBe(true);
    const reservedKey = { keyId: "reserved", role: hostA.role, organization: "test-project",
      publicKeyPem: hostA.publicKeyPem, fingerprint: hostA.fingerprint };
    const reserved = evaluateLaunchPolicy({ ...policy, trustedKeys: [...policy.trustedKeys, reservedKey] });
    expect(reserved.valid).toBe(true);
    const sameKey = await evaluateGateLedger(ledger([signedRecord(payload)]), reserved, COMMIT, context);
    expect(sameKey.gates.soloSoak.evidenceSatisfied).toBe(false);
    expect(await check([first])).toBe(false);
    expect(await check([first, first])).toBe(false);
    expect(await check([first, { ...second, signatures: [{ ...first.signatures[0], keyId: hostB.fingerprint }] }])).toBe(false);
    expect(await check([first, second], { inventory: JSON.stringify([hostA.publicKeyPem, hostA.publicKeyPem]) })).toBe(false);
    // Same valid observations in different bytes still require fresh host signatures.
    expect(await check([first, second], { "restore-drill-evidence": JSON.stringify(drillFixture(), null, 2) })).toBe(false);
    // Individually valid 72-hour logs from different weeks cannot establish a joint run.
    const earlier = original.checkpoints.map((row: { at: string }) => ({
      ...row, at: new Date(Date.parse(row.at) - 7 * 86400000).toISOString(),
    }));
    expect(await check([first, signed({ checkpoints: earlier })])).toBe(false);
    // Matching totals cannot hide a reward left pending after settlement.
    const unsettled = structuredClone(original.checkpoints);
    unsettled[1].utxoAtoms = String(BigInt(unsettled[1].utxoAtoms) - 1n);
    unsettled[1].pendingAtoms = "1";
    expect(await check([first, signed({ checkpoints: unsettled })])).toBe(false);
    for (const change of [{ summarySha256: SHA }, { hostname: "private" }, { accelerated: null }, { checkpoints: [] },
      { accelerated: { ...original.accelerated, hash: SHA } }, { accelerated: { ...original.accelerated, height: 99999 } }]) {
      expect(await check([first, signed(change)])).toBe(false);
    }
    for (const change of [{ at: original.checkpoints[1].at }, { elapsedMs: 1 }, { utxoAtoms: "0" }, { pendingAtoms: "1" },
      { height: 7 }, { hash: SHA }, { endpoint: "private" }]) {
      const checkpoints = structuredClone(original.checkpoints);
      Object.assign(checkpoints[3], change);
      expect(await check([first, signed({ checkpoints })])).toBe(false);
    }
  });

  it("requires three policy keys and separates the release signer and reviewers", async () => {
    const tooFew = { ...policy, trustedKeys: [policy.trustedKeys[0], policy.trustedKeys[2]] };
    expect(evaluateLaunchPolicy(tooFew).valid).toBe(false);
    const request = validRequest();
    const sameOrg = { ...policy, trustedKeys: policy.trustedKeys.map((k, i) =>
      i === 2 ? { ...k, organization: "Test-Project " } : k) };
    expect((await evaluateLaunchRequest({ ...request, policy: sameOrg })).reasons.join()).toContain("signing organization");
    const absentIssuer = { ...policy, trustedKeys: policy.trustedKeys.map((k, i) =>
      i === 1 ? { ...k, organization: reviewer.keyId } : k) };
    expect(evaluateLaunchPolicy(absentIssuer).valid).toBe(false);
    const launchRecord = signedRecord(request.launchRecord.payload, [reviewer, secondReviewer]);
    expect((await evaluateLaunchRequest({ ...request, launchRecord })).reasons.join()).toContain("release signer");
    for (const record of request.ledger.records) {
      const single = { ...record, signatures: record.signatures.slice(0, 1) };
      const result = await evaluateGateLedger(ledger([single]), evaluateLaunchPolicy(policy), COMMIT, context);
      expect(result.gates[record.payload.gate].reasons.join()).toContain("only 1 valid signatures");
    }
  });

  it("rejects non-Ed25519 keys and private material in the public policy", () => {
    const pair = generateKeyPairSync("x25519");
    expect(() => keyFingerprint(pair.publicKey.export({ type: "spki", format: "pem" }).toString())).toThrow();
    expect(() => keyFingerprint(reviewer.privateKeyPem)).toThrow();
    expect(evaluateLaunchPolicy({ ...policy, trustedKeys: [releaseA, reviewer] }).valid).toBe(false);
  });

  it("rejects a signed negative activation height", async () => {
    const request = validRequest();
    const launchRecord = signedRecord({ ...request.launchRecord.payload, activation: { valueBearing: true, earliestActivationHeight: -1 } });
    expect((await evaluateLaunchRequest({ ...request, launchRecord })).reasons.join()).toContain("activation height");
  });

  it("binds the signed launch record to the observed release artifact digest", async () => {
    const { artifactSha256, ...request } = validRequest();
    const missing = await evaluateLaunchRequest(request);
    expect(missing.ready).toBe(false);
    expect(missing.reasons).toContain("release artifact SHA-256 is missing or malformed");
    const mismatch = await evaluateLaunchRequest({ ...request, artifactSha256: "c".repeat(64) });
    expect(mismatch.ready).toBe(false);
    expect(mismatch.reasons).toContain("release artifact SHA-256 does not match the signed launch record");
    const matching = await evaluateLaunchRequest({ ...request, artifactSha256 });
    expect(missing.reasons).toEqual([...matching.reasons, "release artifact SHA-256 is missing or malformed"]);
    expect(mismatch.gates.reproducibleArtifacts.evidenceSatisfied).toBe(false);
    expect(matching.gates.reproducibleArtifacts.evidenceSatisfied).toBe(true);
  });

  it("rejects tampered records, duplicate signers, wrong genesis and stale windows", async () => {
    const request = validRequest();

    const tampered = structuredClone(request);
    (tampered.launchRecord.payload as { artifactSha256: string }).artifactSha256 = "f".repeat(64);
    expect((await evaluateLaunchRequest(tampered)).reasons.join(" ")).toMatch(/does not verify/);

    const duplicated = structuredClone(request);
    duplicated.launchRecord.signatures = [
      ...duplicated.launchRecord.signatures,
      duplicated.launchRecord.signatures[0]!,
    ];
    expect((await evaluateLaunchRequest(duplicated)).reasons.join(" ")).toMatch(/duplicates signer/);

    const wrongGenesis = structuredClone(request);
    (wrongGenesis.launchRecord.payload.network as { genesisHash: string }).genesisHash = SHA;
    expect((await evaluateLaunchRequest(wrongGenesis)).reasons.join(" ")).toMatch(/does not match the compiled mainnet identity/);

    const expired = structuredClone(request);
    (expired.launchRecord.payload as { expiresAt: string }).expiresAt = new Date(NOW - 1000).toISOString();
    expect((await evaluateLaunchRequest(expired)).reasons.join(" ")).toMatch(/expired/);
  });

  it("requires a signed evidence record for every gate and the exact artifact set", async () => {
    const request = validRequest();
    const missingGate = structuredClone(request);
    (missingGate.ledger as { records: unknown[] }).records.pop();
    const missing = await evaluateLaunchRequest(missingGate);
    expect(missing.ready).toBe(false);
    expect(missing.reasons.join(" ")).toMatch(/incomplete evidence/);
    expect(missing.gates.independentSecurityReview.reasons.join(" ")).toMatch(/no signed evidence record/);

    const missingArtifact = structuredClone(request);
    const first = (missingArtifact.ledger as unknown as { records: { payload: { artifacts: unknown[] } }[] }).records[0]!;
    first.payload.artifacts.pop();
    const result = await evaluateLaunchRequest(missingArtifact);
    expect(result.ready).toBe(false);
    expect(result.gates.proofSystem.reasons.join(" ")).toMatch(/artifacts do not match/);
  });

  it("rejects a launch record that is not bound to the current evidence ledger", async () => {
    const request = validRequest();
    const rebound = structuredClone(request);
    (rebound.launchRecord.payload as { ledgerSha256: string }).ledgerSha256 = SHA;
    expect((await evaluateLaunchRequest(rebound)).reasons.join(" ")).toMatch(/not bound to the current gate evidence ledger/);
  });

  it("canonical signing is independent of object key order", async () => {
    expect(sha256Canonical({ b: 2, a: { d: 4, c: 3 } })).toBe(sha256Canonical({ a: { c: 3, d: 4 }, b: 2 }));
    expect(() => sha256Canonical({ a: undefined })).toThrow(/cannot be signed/);
  });
});
