import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { verifyGateFiles, type GateEvidenceContext } from "./gate-artifacts.js";
import {
  MAINNET_GATE_KEYS,
  MAINNET_READINESS,
  assertMainnetLaunchAllowed,
  type MainnetGateKey,
  type MainnetReadinessRecord,
} from "./mainnet-readiness.js";
import { MAINNET_NETWORK, networkGenesisHash } from "./networks.js";
import {
  evaluateBuiltInProofRegistry,
  evaluateProofRegistryManifest,
  TRUSTED_KEY_ID,
  type BuiltInRegistryEvaluation,
  type ProofRegistryEvaluation,
} from "../crypto/proof-registry.js";

/**
 * Gate-closure and launch control.
 *
 * The readiness booleans in mainnet-readiness.ts say *what* must be true. This
 * module says *how a gate becomes true*: every gate has a fixed list of
 * required artifacts, verification commands and reviewer requirements. A value-bearing launch
 * additionally requires an M-of-N signed, release-specific launch record bound
 * to the evidence ledger, the reviewed proof registry and the compiled chain
 * identity. With no trusted keys and no evidence in the repository, all of
 * this fails closed.
 *
 * Nothing here marks a gate true. It only verifies evidence that external
 * people and reproducible runs must produce.
 */

export const LAUNCH_CONTROL_SCHEMA_VERSION = 1;
export const MIN_GATE_SIGNATURES = 2;
const SHA256 = /^(?!0{64})[0-9a-f]{64}$/;
const COMMIT = /^(?!0{40})[0-9a-f]{40}$/;
const CI_ATTEMPT = /^https:\/\/github\.com\/topnodrog\/junctiongenerator\/actions\/runs\/([1-9]\d{0,18})\/attempts\/([1-9]\d{0,5})$/;
const BASE64_ED25519 = /^[A-Za-z0-9+/]{86}==$/;

export type ReviewerRole = "release-signer" | "independent-reviewer";

export interface TrustedKey {
  readonly keyId: string;
  readonly publicKeyPem: string;
  readonly fingerprint: string;
  readonly role: ReviewerRole;
  readonly organization?: string;
}

export interface LaunchPolicy {
  readonly schemaVersion: 1;
  readonly network: string;
  /** Distinct signatures required on the launch record. */
  readonly threshold: number;
  /** Independent (non-project) signatures required on the launch record. */
  readonly minIndependentReviewers: number;
  readonly trustedKeys: readonly TrustedKey[];
}

export interface EnvelopeSignature {
  readonly keyId: string;
  readonly algorithm: "Ed25519";
  readonly signature: string;
}

export interface SignedEnvelope<T> {
  readonly payload: T;
  readonly signatures: readonly EnvelopeSignature[];
}

export interface GateRequirement {
  readonly summary: string;
  readonly owner: string;
  readonly deliverable: string;
  readonly requiredArtifacts: readonly string[];
  readonly verificationCommands: readonly string[];
  readonly requiresIndependentReview: boolean;
}

/** The concrete unblock contract for every mainnet gate. */
export const GATE_EVIDENCE_REQUIREMENTS: Readonly<Record<MainnetGateKey, GateRequirement>> = Object.freeze({
  proofSystem: {
    summary: "Real, externally reviewed proving/verifying keys; no simulation receipts or placeholder keys.",
    owner: "Cryptography lead + independent ZK reviewers",
    deliverable: "Versioned ceremony transcript, signed proof-registry manifest, strict verifier tests",
    requiredArtifacts: ["proof-registry", "ceremony-transcript", "verifier-binary", "external-crypto-review"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/proof-registry.test.ts",
      "npm run proof:registry -- --check",
    ],
    requiresIndependentReview: true,
  },
  postQuantumSecurity: {
    summary: "End-to-end quantum-safe proofs, commitments, transport, backup and upgrade keys.",
    owner: "Cryptography lead + independent PQ reviewers",
    deliverable: "Full-length commitments, PQ proof backend, key-migration spec, adversarial tests",
    requiredArtifacts: ["pq-threat-model", "pq-migration-spec", "pq-adversarial-tests", "external-crypto-review"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/pq-signatures.test.ts src/tests/pq-zkp.test.ts",
      "npm run pq:evaluate",
    ],
    requiresIndependentReview: true,
  },
  paymentPrivacy: {
    summary: "Zcash-like shielded value with recipient-exclusive spending and separate viewing keys.",
    owner: "Protocol + wallet leads + external privacy reviewers",
    deliverable: "Implemented V3 shielded transaction, wallet scanning/recovery, value-conservation tests",
    requiredArtifacts: ["shielded-spec", "shielded-adversarial-tests", "wallet-recovery-tests", "external-crypto-review"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/shielded-payments.test.ts src/tests/wallet-recovery.test.ts",
    ],
    requiresIndependentReview: true,
  },
  usefulServices: {
    summary: "Authenticated funded dispatch, verifiable completion/availability and exactly-once settlement.",
    owner: "Broker + consensus leads",
    deliverable: "Remote dispatch API, consensus ledger settlement, storage availability challenges",
    requiredArtifacts: ["service-settlement-spec", "funded-work-tests", "recovery-tests"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/funded-work.test.ts src/tests/assigned-work.test.ts",
      "npm test -- --runTestsByPath src/tests/reorg.test.ts",
    ],
    requiresIndependentReview: false,
  },
  governance: {
    summary: "Bounded authority, versioned upgrades, budgets and tested emergency recovery.",
    owner: "Protocol lead + independent governance reviewer",
    deliverable: "Governance spec, authority-limit tests, upgrade/recovery drills",
    requiredArtifacts: ["governance-spec", "governance-tests", "recovery-drill-evidence", "external-review"],
    verificationCommands: ["npm test -- --runTestsByPath src/tests/governance.test.ts"],
    requiresIndependentReview: true,
  },
  deterministicConsensus: {
    summary: "Exact arithmetic, canonical fork ordering, replay and restart determinism.",
    owner: "Consensus lead",
    deliverable: "Pinned cross-platform vectors and restart validation",
    requiredArtifacts: ["consensus-vectors", "restart-evidence"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/candidate-consensus.test.ts src/tests/canonical.test.ts",
    ],
    requiresIndependentReview: false,
  },
  permissionlessProduction: {
    summary: "No designated producer; proposer identity bound into headers and enforced by validation/fork choice.",
    owner: "Consensus lead + independent consensus reviewer",
    deliverable: "Enforced proposer schedule, adversarial proposer tests, activation height",
    requiredArtifacts: ["proposer-spec", "proposer-adversarial-tests", "activation-plan", "external-review"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/proposer.test.ts src/tests/network-identity.test.ts",
    ],
    requiresIndependentReview: true,
  },
  peerAuthentication: {
    summary: "Authenticated P2P identities, sessions, messages and replay protection.",
    owner: "Networking lead",
    deliverable: "Mutual handshake, sequence/replay and transport-bound acceptance tests",
    requiredArtifacts: ["session-acceptance-tests", "transport-bounds-tests"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/network-authentication.test.ts src/tests/auth-session.test.ts src/tests/transport-bounds.test.ts",
    ],
    requiresIndependentReview: false,
  },
  validatorEconomics: {
    summary: "Specified, tested issuance, fees, bonds, rewards, slashing and activation heights.",
    owner: "Economics + consensus leads + independent economics reviewer",
    deliverable: "Consensus-owned bond ledger, adversarial reward/slash tests, activation spec",
    requiredArtifacts: ["economics-spec", "bond-adversarial-tests", "activation-plan", "external-review"],
    verificationCommands: [
      "npm test -- --runTestsByPath src/tests/validator-bonds.test.ts src/tests/emission.test.ts",
    ],
    requiresIndependentReview: true,
  },
  reproducibleArtifacts: {
    summary: "Clean rebuilds produce matching signed binaries, containers, SBOMs and genesis manifests.",
    owner: "Release engineer",
    deliverable: "Two independent reviewers from different organizations must rebuild and sign the same mainnet archive, manifest and software inventory.",
    requiredArtifacts: ["release-archive", "release-manifest", "sbom", "independent-rebuild-attestation"],
    verificationCommands: ["npm run release:check", "npm run release:stage -- --from-head", "npm run release:verify"],
    requiresIndependentReview: true,
  },
  soloSoak: {
    summary: "Owner-controlled multi-host accelerated and real-cadence rehearsals with immutable evidence.",
    owner: "Operations lead + independent operators",
    deliverable: "Restart, seed-loss, reorg and 72-hour/cadence soak evidence",
    requiredArtifacts: ["soak-evidence", "soak-log", "restore-drill-evidence", "inventory", "external-review"],
    verificationCommands: ["npm run solo-soak -- --blocks 100000 --nodes 5", "npm run gates:status"],
    requiresIndependentReview: true,
  },
  independentSecurityReview: {
    summary: "External consensus, cryptography, network and economics review with no unresolved high/critical findings.",
    owner: "Independent reviewers (not the project owner)",
    deliverable: "Signed reports, resolved findings, re-review, public disclosure record",
    requiredArtifacts: ["external-review-reports", "findings-register", "remediation-attestation", "disclosure-record"],
    verificationCommands: ["npm run gates:evidence -- --verify"],
    requiresIndependentReview: true,
  },
});

for (const requirement of Object.values(GATE_EVIDENCE_REQUIREMENTS)) {
  Object.freeze(requirement.requiredArtifacts);
  Object.freeze(requirement.verificationCommands);
  Object.freeze(requirement);
}

// ── Canonical signing ────────────────────────────────────────────────────────

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non-finite number cannot be signed");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => {
      if (record[key] === undefined) throw new Error(`undefined field ${key} cannot be signed`);
      return `${JSON.stringify(key)}:${canonicalJson(record[key])}`;
    }).join(",")}}`;
  }
  throw new Error("unsupported value cannot be signed");
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

export function keyFingerprint(publicKeyPem: string): string {
  if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=]{60}\r?\n-----END PUBLIC KEY-----\s*$/.test(publicKeyPem)) {
    throw new Error("expected a public Ed25519 SPKI PEM");
  }
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("expected an Ed25519 public key");
  const der = key.export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("hex");
}

export function signPayload<T>(payload: T, privateKeyPem: string, keyId: string): EnvelopeSignature {
  const key = createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== "ed25519" || !TRUSTED_KEY_ID.test(keyId)) throw new Error("invalid Ed25519 signer");
  return {
    keyId,
    algorithm: "Ed25519",
    signature: sign(null, Buffer.from(canonicalJson(payload), "utf8"), key).toString("base64"),
  };
}

// ── Policy and signature verification ────────────────────────────────────────

export interface PolicyEvaluation {
  readonly valid: boolean;
  readonly reasons: readonly string[];
  readonly keyById: ReadonlyMap<string, TrustedKey>;
}

export function evaluateLaunchPolicy(policy: unknown): PolicyEvaluation {
  const reasons: string[] = [];
  const keyById = new Map<string, TrustedKey>();
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    return { valid: false, reasons: ["launch policy is missing or not an object"], keyById };
  }
  const p = policy as Record<string, unknown>;
  if (p.schemaVersion !== LAUNCH_CONTROL_SCHEMA_VERSION) reasons.push("unsupported launch policy schemaVersion");
  if (p.network !== MAINNET_NETWORK.chainId) reasons.push("launch policy is bound to a different network");
  if (!Number.isSafeInteger(p.threshold) || (p.threshold as number) < 2 || (p.threshold as number) > 16) {
    reasons.push("launch policy threshold must be an integer from 2 to 16");
  }
  if (!Number.isSafeInteger(p.minIndependentReviewers) || (p.minIndependentReviewers as number) < 1) {
    reasons.push("launch policy must require at least one independent reviewer signature");
  }
  if (!Array.isArray(p.trustedKeys)) {
    reasons.push("launch policy has no trustedKeys array");
  } else {
    const fingerprints = new Set<string>();
    for (const [index, entry] of p.trustedKeys.entries()) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        reasons.push(`trustedKeys[${index}] is not an object`);
        continue;
      }
      const key = entry as Record<string, unknown>;
      let fingerprint = "";
      try {
        if (typeof key.publicKeyPem !== "string" || Object.hasOwn(key, "privateKeyPem")) throw Error();
        fingerprint = keyFingerprint(key.publicKeyPem);
        if (key.fingerprint !== fingerprint) reasons.push(`trustedKeys[${index}] fingerprint does not match its public key`);
      } catch {
        reasons.push(`trustedKeys[${index}] publicKeyPem is not a valid Ed25519 public key`);
      }
      if (typeof key.keyId !== "string" || !TRUSTED_KEY_ID.test(key.keyId) || keyById.has(key.keyId)) {
        reasons.push(`trustedKeys[${index}] keyId is malformed or duplicated`);
      }
      if (key.role !== "release-signer" && key.role !== "independent-reviewer") {
        reasons.push(`trustedKeys[${index}] role is invalid`);
      }
      if (fingerprints.has(fingerprint)) reasons.push(`trustedKeys[${index}] reuses a public key`);
      fingerprints.add(fingerprint);
      if (TRUSTED_KEY_ID.test(String(key.keyId ?? "")) && !keyById.has(String(key.keyId))) {
        keyById.set(String(key.keyId), entry as unknown as TrustedKey);
      }
    }
    if (fingerprints.size < 3) reasons.push("launch policy needs at least three distinct public keys");
    const organizations = new Set([...keyById.values()].map(key =>
      typeof key.organization === "string" ? key.organization.trim().toLowerCase() : ""));
    if (organizations.has("") || organizations.size < 2) reasons.push("at least two verified organizations must be named");
    if (![...keyById.values()].some(key => key.role === "release-signer")) reasons.push("launch policy has no release signer");
    if (p.trustedKeys.length < (p.threshold as number)) reasons.push("threshold exceeds the number of trusted keys");
    const reviewerCount = [...keyById.values()].filter((key) => key.role === "independent-reviewer").length;
    if (!reviewerCount) {
      reasons.push("launch policy has no independent reviewer key");
    } else if (reviewerCount < (p.minIndependentReviewers as number)) {
      reasons.push("launch policy requires more independent reviewers than it trusts");
    }
  }
  return { valid: reasons.length === 0, reasons, keyById };
}

export interface EnvelopeEvaluation {
  readonly valid: boolean;
  readonly reasons: readonly string[];
  readonly signers: readonly TrustedKey[];
}

export function verifyEnvelope(
  envelope: unknown,
  policyEval: PolicyEvaluation,
  expectedKind: string,
  minimumSigners = 1,
  minimumIndependentReviewers: number | boolean = 0,
): EnvelopeEvaluation {
  if (!policyEval.valid) {
    return { valid: false, reasons: ["signatures require a valid launch policy"], signers: [] };
  }
  const reasons: string[] = [];
  if (envelope === null || typeof envelope !== "object" || Array.isArray(envelope)) {
    return { valid: false, reasons: ["signed envelope is missing or not an object"], signers: [] };
  }
  const e = envelope as Record<string, unknown>;
  const payload = e.payload as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, reasons: ["signed envelope has no object payload"], signers: [] };
  }
  if (payload.kind !== expectedKind || payload.schemaVersion !== LAUNCH_CONTROL_SCHEMA_VERSION) {
    reasons.push("signed payload kind or schemaVersion does not match");
  }
  if (!Array.isArray(e.signatures) || e.signatures.length === 0 || e.signatures.length > 32) {
    return { valid: false, reasons: [...reasons, "signed envelope has no usable signatures"], signers: [] };
  }
  const signers: TrustedKey[] = [];
  const seen = new Set<string>();
  let bytes: Buffer;
  try {
    bytes = Buffer.from(canonicalJson(payload), "utf8");
  } catch (error) {
    return { valid: false, reasons: [...reasons, (error as Error).message], signers: [] };
  }
  for (const [index, raw] of e.signatures.entries()) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      reasons.push(`signatures[${index}] is not an object`);
      continue;
    }
    const s = raw as Record<string, unknown>;
    const key = policyEval.keyById.get(String(s.keyId ?? ""));
    if (!key || typeof s.keyId !== "string" || s.algorithm !== "Ed25519" || typeof s.signature !== "string"
        || !BASE64_ED25519.test(s.signature) || Buffer.from(s.signature, "base64").toString("base64") !== s.signature) {
      reasons.push(`signatures[${index}] is unknown, malformed, or uses the wrong algorithm`);
      continue;
    }
    if (seen.has(key.keyId)) {
      reasons.push(`signatures[${index}] duplicates signer ${key.keyId}`);
      continue;
    }
    try {
      if (!verify(null, bytes, createPublicKey(key.publicKeyPem), Buffer.from(s.signature, "base64"))) {
        reasons.push(`signatures[${index}] does not verify`);
        continue;
      }
    } catch {
      reasons.push(`signatures[${index}] does not verify`);
      continue;
    }
    seen.add(key.keyId);
    signers.push(key);
  }
  const independents = signers.filter((k) => k.role === "independent-reviewer").length;
  const organizations = signers.map(key => key.organization!.trim().toLowerCase());
  if (signers.some((key, i) => key.role === "independent-reviewer"
      && organizations.some((org, j) => i !== j && org === organizations[i]))) {
    reasons.push("independent reviewers cannot share a signing organization");
  }
  if (signers.length < minimumSigners) reasons.push(`only ${signers.length} valid signatures; ${minimumSigners} required`);
  const requiredReviewers = Number(minimumIndependentReviewers);
  if (independents < requiredReviewers) {
    reasons.push(`expected ${requiredReviewers} independent reviewer signatures, received ${independents}`);
  }
  return { valid: reasons.length === 0, reasons, signers };
}

// ── Gate evidence ledger ──────────────────────────────────────────────────────

export interface GateArtifact {
  readonly kind: string;
  readonly path: string;
  readonly sha256: string;
}

export interface GateEvidencePayload {
  readonly schemaVersion: 1;
  readonly kind: "jgc-gate-evidence";
  readonly gate: MainnetGateKey;
  readonly status: "satisfied";
  readonly releaseCommit: string;
  readonly summary: string;
  readonly artifacts: readonly GateArtifact[];
  readonly verificationCommands: readonly string[];
  readonly ciRun: string;
  readonly externalReview?: {
    readonly reportSha256: string;
    readonly reviewerKeyIds: readonly string[];
    readonly findings: "none-high-or-critical";
  };
}

export interface GateEvidenceLedger {
  readonly schemaVersion: 1;
  readonly releaseCommit: string;
  readonly records: readonly SignedEnvelope<GateEvidencePayload>[];
}

export interface GateEvidenceState {
  readonly gate: MainnetGateKey;
  readonly baselineGate: boolean;
  readonly evidenceSatisfied: boolean;
  readonly reasons: readonly string[];
  readonly requirement: GateRequirement;
}

export interface GateLedgerEvaluation {
  readonly satisfied: boolean;
  readonly ledgerSha256: string;
  readonly gates: Readonly<Record<MainnetGateKey, GateEvidenceState>>;
  readonly reasons: readonly string[];
}

// Take paths only from our compiled contract, never the submitted record.
export function requiredTests(gate: MainnetGateKey): string[] {
  return GATE_EVIDENCE_REQUIREMENTS[gate].verificationCommands
    .flatMap(command => command.split(" ").filter(arg => arg.startsWith("src/tests/")));
}

const repo = "topnodrog/junctiongenerator";
const project = (path: string) => fetch("https://api.github.com/repos/" + repo + path,
  { redirect: "error", signal: AbortSignal.timeout(15000) });

// A green workflow may have run before a required suite even existed.
async function releaseFiles(commit: string): Promise<Set<string>> {
  const paths = new Set<string>();
  try {
    const response = await project("/git/trees/" + commit + "?recursive=1");
    if (!response.ok) return paths;
    const result = await response.json() as { truncated: boolean; tree: unknown[] };
    if (result.truncated !== false || !Array.isArray(result.tree)) return paths;
    for (const entry of result.tree) {
      const file = entry as { type: string; mode: string; size: number; path: string };
      if (file?.type === "blob" && (file.mode === "100644" || file.mode === "100755")
          && Number.isSafeInteger(file.size) && file.size > 0) paths.add(file.path);
    }
  } catch { paths.clear(); }
  return paths;
}

// Only confirm a signed project run after checking the underlying evidence files.
async function successfulAttempt(url: string, commit: string): Promise<string | null> {
  const [, id, attempt] = CI_ATTEMPT.exec(url)!;
  try {
    const response = await project("/actions/runs/" + id + "/attempts/" + attempt);
    if (!response.ok) return null;
    const run = await response.json() as { path: string; id: number; run_attempt: number; status: string; conclusion: string;
      repository: { full_name: string }; head_repository: { full_name: string }; head_sha: string };
    return String(run.id) === id && String(run.run_attempt) === attempt && run.status === "completed"
      && run.conclusion === "success" && run.head_sha === commit
      && run.repository.full_name === repo && run.head_repository.full_name === repo
      && typeof run.path === "string" && run.path.startsWith(".github/workflows/") ? run.path : null;
  } catch { return null; }
}

export async function evaluateGateLedger(
  ledger: unknown,
  policyEval: PolicyEvaluation,
  releaseCommit?: string,
  context: GateEvidenceContext = {},
): Promise<GateLedgerEvaluation> {
  const runs = new Map<string, string | null>();
  let files: Set<string> | undefined;
  const reasons: string[] = [];
  const states = {} as Record<MainnetGateKey, GateEvidenceState>;
  const records = new Map<MainnetGateKey, SignedEnvelope<GateEvidencePayload>>();
  const l = ledger as Record<string, unknown> | null;
  if (!l || typeof l !== "object" || Array.isArray(l)) {
    reasons.push("gate evidence ledger is missing or not an object");
  } else {
    if (l.schemaVersion !== LAUNCH_CONTROL_SCHEMA_VERSION) reasons.push("unsupported gate ledger schemaVersion");
    if (typeof l.releaseCommit !== "string" || !COMMIT.test(l.releaseCommit)) {
      reasons.push("gate ledger releaseCommit must be a full 40-character Git commit hash");
    }
    if (releaseCommit && l.releaseCommit !== releaseCommit) reasons.push("gate ledger is bound to a different release commit");
    if (!Array.isArray(l.records) || l.records.length > MAINNET_GATE_KEYS.length) reasons.push("gate ledger records are missing or oversized");
    else for (const raw of l.records) {
      const payload = (raw as Record<string, unknown> | null)?.payload as GateEvidencePayload | undefined;
      if (!payload || !MAINNET_GATE_KEYS.includes(payload.gate)) {
        reasons.push("gate ledger contains a record with an unknown gate");
        continue;
      }
      if (records.has(payload.gate)) reasons.push(`duplicate evidence record for ${payload.gate}`);
      else records.set(payload.gate, raw as SignedEnvelope<GateEvidencePayload>);
    }
  }

  let ledgerSha256 = "";
  try { ledgerSha256 = sha256Canonical(ledger ?? null); }
  catch { reasons.push("gate ledger cannot be canonically signed"); }
  for (const gate of MAINNET_GATE_KEYS) {
    const requirement = GATE_EVIDENCE_REQUIREMENTS[gate];
    const gateReasons: string[] = reasons.length ? ["gate ledger is invalid"] : [];
    const record = records.get(gate);
    if (!record) {
      gateReasons.push("no signed evidence record");
    } else {
      const p = record.payload;
      if (p.status !== "satisfied") gateReasons.push("evidence status is not satisfied");
      if (typeof p.summary !== "string" || !p.summary.trim()) gateReasons.push("evidence summary is missing");
      if (typeof p.ciRun !== "string" || !CI_ATTEMPT.test(p.ciRun)) {
        gateReasons.push("the exact project CI attempt URL is required");
      }
      if (typeof p.releaseCommit !== "string" || !COMMIT.test(p.releaseCommit)
          || p.releaseCommit !== l?.releaseCommit || (releaseCommit !== undefined && p.releaseCommit !== releaseCommit)) {
        gateReasons.push("evidence is not bound to this release commit");
      }
      const expected = [...requirement.requiredArtifacts].sort();
      const present = Array.isArray(p.artifacts)
        ? p.artifacts.map((a) => typeof a?.kind === "string" ? a.kind : "").sort()
        : [];
      if (JSON.stringify(present) !== JSON.stringify(expected)) {
        gateReasons.push(`artifacts do not match the required set: ${expected.join(", ")}`);
      }
      if (Array.isArray(p.artifacts)) {
        for (const artifact of p.artifacts) {
          if (!artifact || typeof artifact.path !== "string" || !artifact.path.trim()
              || typeof artifact.sha256 !== "string" || !SHA256.test(artifact.sha256)) {
            gateReasons.push("an artifact has no path or a malformed sha256");
            break;
          }
        }
      }
      const expectedCommands = [...requirement.verificationCommands].sort();
      const actualCommands = Array.isArray(p.verificationCommands) && p.verificationCommands.every(c => typeof c === "string")
        ? [...p.verificationCommands].sort()
        : [];
      if (JSON.stringify(actualCommands) !== JSON.stringify(expectedCommands)) {
        gateReasons.push("verification commands do not match the gate contract");
      }
      const envelope = verifyEnvelope(record, policyEval, "jgc-gate-evidence", MIN_GATE_SIGNATURES,
        gate === "reproducibleArtifacts" ? 2 : requirement.requiresIndependentReview);
      const signingReviewers = envelope.signers.filter(key => key.role === "independent-reviewer").map(key => key.keyId);
      if (!envelope.valid) gateReasons.push(...envelope.reasons);
      if (requirement.requiresIndependentReview) {
        if (!p.externalReview || typeof p.externalReview.reportSha256 !== "string" || !SHA256.test(p.externalReview.reportSha256)
            || !Array.isArray(p.externalReview.reviewerKeyIds)
            || p.externalReview.reviewerKeyIds.length < 1
            || p.externalReview.findings !== "none-high-or-critical") {
          gateReasons.push("independent review attestation is missing or has unresolved findings");
        } else {
          const namedReviewers = new Set(p.externalReview.reviewerKeyIds);
          if (namedReviewers.size !== p.externalReview.reviewerKeyIds.length) {
            gateReasons.push("independent review attestation lists a reviewer more than once");
          }
          if (p.externalReview.reviewerKeyIds.some((id) => !signingReviewers.includes(id))) {
            gateReasons.push("each named reviewer must provide a valid independent reviewer signature");
          }
        }
      } else if (p.externalReview !== undefined) {
        gateReasons.push("unexpected external review without a required report file");
      }
      if (!gateReasons.length) gateReasons.push(...verifyGateFiles(p, context));
      if (!gateReasons.length) {
        if (!runs.has(p.ciRun)) runs.set(p.ciRun, await successfulAttempt(p.ciRun, p.releaseCommit));
        const workflow = runs.get(p.ciRun);
        const tests = requiredTests(gate);
        if (!workflow) gateReasons.push("successful project CI for this release was not confirmed");
        else if (gate === "reproducibleArtifacts" && workflow !== ".github/workflows/jgc-node-release.yml") {
          gateReasons.push("the runner release workflow must pass for this commit");
        } else if (![".github/workflows/jgc-node-ci.yml", ".github/workflows/jgc-node-release.yml"].includes(workflow)) {
          gateReasons.push("the node test or release workflow must pass for this commit");
        } else if (tests.length) {
          files ??= await releaseFiles(p.releaseCommit);
          for (const path of tests) {
            if (!files.has("packages/jgc-node/" + path)) gateReasons.push("test unverified at release commit: " + path);
          }
        }
      }
    }
    states[gate] = {
      gate,
      baselineGate: MAINNET_READINESS.gates[gate],
      evidenceSatisfied: gateReasons.length === 0,
      reasons: gateReasons.length ? gateReasons : ["signed evidence accepted"],
      requirement,
    };
  }

  const unsatisfied = MAINNET_GATE_KEYS.filter((gate) => !states[gate].evidenceSatisfied);
  if (unsatisfied.length) reasons.push(`unsigned or incomplete evidence for: ${unsatisfied.join(", ")}`);
  return {
    satisfied: reasons.length === 0,
    ledgerSha256,
    gates: states,
    reasons,
  };
}

// ── Signed launch record ─────────────────────────────────────────────────────

export interface MainnetLaunchPayload {
  readonly schemaVersion: 1;
  readonly kind: "jgc-mainnet-launch-record";
  readonly network: {
    readonly chainId: string;
    readonly consensusVersion: number;
    readonly proofMode: string;
    readonly genesisHash: string;
  };
  readonly releaseCommit: string;
  readonly artifactSha256: string;
  readonly proofRegistrySha256: string;
  readonly ledgerSha256: string;
  readonly readiness: MainnetReadinessRecord;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly activation: {
    readonly valueBearing: true;
    readonly earliestActivationHeight: number;
  };
}

export interface LaunchEvaluation {
  readonly ready: boolean;
  readonly status: "blocked" | "candidate" | "ready";
  readonly reasons: readonly string[];
  readonly signers: readonly string[];
  readonly gates: Readonly<Record<MainnetGateKey, GateEvidenceState>>;
  readonly proofRegistry: ProofRegistryEvaluation;
  readonly builtInProofRegistry: BuiltInRegistryEvaluation;
}

export async function evaluateLaunchRequest(input: GateEvidenceContext & {
  policy: unknown;
  launchRecord: unknown;
  ledger: unknown;
  proofRegistry: unknown;
  now?: number;
}): Promise<LaunchEvaluation> {
  const reasons: string[] = [];
  const policyEval = evaluateLaunchPolicy(input.policy);
  if (!policyEval.valid) reasons.push(...policyEval.reasons);

  const record = input.launchRecord as { payload?: MainnetLaunchPayload } | null;
  const payload = record?.payload;
  const ledgerEval = await evaluateGateLedger(input.ledger, policyEval, payload?.releaseCommit, input);
  const proofRegistry = evaluateProofRegistryManifest(input.proofRegistry);
  const builtInProofRegistry = evaluateBuiltInProofRegistry(input.proofRegistry);
  try {
    assertMainnetLaunchAllowed();
  } catch (error) {
    reasons.push(`compiled readiness: ${(error as Error).message}`);
  }
  if (builtInProofRegistry.status !== "reviewed") {
    reasons.push(`compiled proof registry is ${builtInProofRegistry.status}`);
  }

  if (!payload) {
    reasons.push("no signed, release-specific mainnet launch record is configured");
  } else {
    const policy = input.policy as LaunchPolicy | null;
    const envelope = verifyEnvelope(input.launchRecord, policyEval, "jgc-mainnet-launch-record",
      policy?.threshold ?? 2, policy?.minIndependentReviewers ?? 1);
    if (!envelope.valid) reasons.push(...envelope.reasons);
    const signatures = envelope.signers.map((key) => key.keyId);
    if (!envelope.signers.some(key => key.role === "release-signer")) reasons.push("launch record needs a release signer");

    if (payload.network?.chainId !== MAINNET_NETWORK.chainId
        || payload.network?.consensusVersion !== MAINNET_NETWORK.consensusVersion
        || payload.network?.proofMode !== MAINNET_NETWORK.proofMode
        || payload.network?.genesisHash !== networkGenesisHash(MAINNET_NETWORK)) {
      reasons.push("launch record does not match the compiled mainnet identity and genesis");
    }
    if (typeof payload.releaseCommit !== "string" || !COMMIT.test(payload.releaseCommit)) {
      reasons.push("launch record releaseCommit is malformed");
    }
    if (typeof payload.artifactSha256 !== "string" || !SHA256.test(payload.artifactSha256)) {
      reasons.push("launch record artifactSha256 is malformed");
    }
    if (typeof input.artifactSha256 !== "string" || !SHA256.test(input.artifactSha256)) {
      reasons.push("release artifact SHA-256 is missing or malformed");
    } else if (input.artifactSha256 !== payload.artifactSha256) {
      reasons.push("release artifact SHA-256 does not match the signed launch record");
    }
    if (payload.ledgerSha256 !== ledgerEval.ledgerSha256) {
      reasons.push("launch record is not bound to the current gate evidence ledger");
    }
    if (payload.proofRegistrySha256 !== proofRegistry.registrySha256) {
      reasons.push("launch record is not bound to a reviewed proof registry");
    }
    if (proofRegistry.status !== "reviewed") reasons.push(`proofSystem: ${proofRegistry.reasons.join("; ")}`);
    const now = input.now ?? Date.now();
    const issued = typeof payload.issuedAt === "string" ? Date.parse(payload.issuedAt) : NaN;
    const expires = typeof payload.expiresAt === "string" ? Date.parse(payload.expiresAt) : NaN;
    if (!Number.isFinite(now) || !Number.isFinite(issued) || !Number.isFinite(expires) || issued > now || expires <= now) {
      reasons.push("launch record is missing, not yet valid, or expired");
    }
    if (!payload.activation || payload.activation.valueBearing !== true
        || !Number.isSafeInteger(payload.activation.earliestActivationHeight) || payload.activation.earliestActivationHeight < 0) {
      reasons.push("launch record has no explicit value-bearing activation height");
    }
    try {
      assertMainnetLaunchAllowed(payload.readiness ?? null);
    } catch (error) {
      reasons.push((error as Error).message);
    }
    if (!ledgerEval.satisfied) reasons.push(...ledgerEval.reasons);
    return {
      ready: reasons.length === 0,
      status: reasons.length === 0 ? "ready" : "blocked",
      reasons,
      signers: signatures,
      gates: ledgerEval.gates,
      proofRegistry,
      builtInProofRegistry,
    };
  }

  reasons.push(...ledgerEval.reasons);
  if (proofRegistry.status !== "reviewed") reasons.push(`proofSystem: ${proofRegistry.reasons.join("; ")}`);
  return {
    ready: false,
    status: "blocked",
    reasons,
    signers: [],
    gates: ledgerEval.gates,
    proofRegistry,
    builtInProofRegistry,
  };
}
