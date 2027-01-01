import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { validSoak } from "./release-soak.js";
import { validGovernanceRecovery } from "./governance.js";
import { evaluateProofRegistryManifest, type ProofRegistryManifest } from "../crypto/proof-registry.js";
import { MAINNET_NETWORK, networkGenesisHash } from "./networks.js";
import type { GateArtifact, GateEvidencePayload, PolicyEvaluation } from "./mainnet-launch-control.js";

export interface GateEvidenceContext {
  readonly evidenceRoot?: string;
  readonly proofRegistry?: unknown;
  /** SHA-256 independently computed from the selected launch archive, when present. */
  readonly artifactSha256?: string;
}

// The operator selects an immutable archive. Signed records can only name regular
// files below it. Parse structured evidence from the same bytes we hashed.
function verifyFile(root: string, artifact: GateArtifact): unknown {
  const parts = artifact.path.split("/");
  if (artifact.path.length > 512 || parts.some(part =>
    !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) || part.endsWith(".")
    || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(part))) throw Error();
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw Error();
  }
  const before = lstatSync(path, { bigint: true });
  const json = ["proof-registry", "soak-evidence", "soak-log", "inventory", "restore-drill-evidence", "recovery-drill-evidence",
    "release-manifest", "sbom", "independent-rebuild-attestation"].includes(artifact.kind);
  if (!before.isFile() || before.nlink !== 1n || before.size === 0n || (json && before.size > 2_097_152n)) throw Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const check = () => {
      const stat = fstatSync(fd, { bigint: true });
      if (!stat.isFile() || stat.nlink !== 1n || stat.dev !== before.dev || stat.ino !== before.ino
          || stat.size !== before.size || stat.mtimeNs !== before.mtimeNs || stat.ctimeNs !== before.ctimeNs) throw Error();
    };
    check();
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(65536);
    const chunks: Buffer[] = [];
    for (let remaining = Number(before.size); remaining > 0;) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, remaining), null);
      if (n === 0) throw Error();
      hash.update(buffer.subarray(0, n));
      if (json) chunks.push(Buffer.from(buffer.subarray(0, n)));
      remaining -= n;
    }
    check();
    if (hash.digest("hex") !== artifact.sha256) throw Error();
    return json ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
  } finally {
    closeSync(fd);
  }
}

// Two independent signers bind their rebuilds to the actual archive, V2 file
// inventory and CycloneDX document. A testnet reproducibility demo cannot qualify.
function validRebuild(
  commit: string, parsed: Map<string, unknown>, digests: Map<string, string>,
  reviewers: readonly string[], suppliedArchive?: string,
): boolean {
  const m = parsed.get("release-manifest") as Record<string, unknown> | null;
  if (m?.manifestVersion !== 2 || m.commit !== commit || m.network !== MAINNET_NETWORK.chainId
      || m.genesisHash !== networkGenesisHash(MAINNET_NETWORK) || m.proofMode !== MAINNET_NETWORK.proofMode
      || m.bootstrap !== "operator-supplied" || "seeds" in m
      || !Array.isArray(m.files) || m.files.length === 0 || m.files.length !== m.fileCount) return false;
  const tree = createHash("sha256");
  let previous = "";
  for (const file of m.files) {
    if (typeof file?.path !== "string" || file.path <= previous || /[\\:\x00-\x1f]/.test(file.path)
        || file.path.split("/").some((part: string) => !part || part === "." || part === "..")
        || typeof file.sha256 !== "string" || !/^(?!0{64})[0-9a-f]{64}$/.test(file.sha256)) return false;
    previous = file.path;
    tree.update(file.sha256 + "  " + file.path + "\n");
  }
  if (m.treeSha256 !== tree.digest("hex")) return false;

  const bom = parsed.get("sbom") as { bomFormat?: unknown; components?: unknown;
    metadata?: { component?: { properties?: unknown } } } | null;
  const properties = bom?.metadata?.component?.properties;
  if (bom?.bomFormat !== "CycloneDX" || !Array.isArray(bom.components) || !bom.components.length
      || !Array.isArray(properties)) return false;
  const property = (name: string, expected: string) => {
    const matches = properties.filter(p => p?.name === name);
    return matches.length === 1 && matches[0].value === expected;
  };
  const manifest = digests.get("release-manifest")!;
  if (!property("jgc:release:commit", commit) || !property("jgc:release:manifest:sha256", manifest)) return false;

  const record = parsed.get("independent-rebuild-attestation") as Record<string, unknown> | null;
  const archive = digests.get("release-archive");
  if ((suppliedArchive !== undefined && archive !== suppliedArchive) || record?.kind !== "jgc-independent-rebuild/v1"
      || record.releaseCommit !== commit || !Array.isArray(record.builds)
      || record.builds.length < 2 || record.builds.length !== reviewers.length) return false;
  const seen = new Set<string>();
  for (const build of record.builds) {
    if (!reviewers.includes(build?.reviewerKeyId) || seen.has(build.reviewerKeyId)
        || build.artifactSha256 !== archive || build.manifestSha256 !== manifest
        || build.sbomSha256 !== digests.get("sbom")) return false;
    seen.add(build.reviewerKeyId);
  }
  return true;
}

/** Only called after validating signatures and the exact artifact kinds. */
export function verifyGateFiles(payload: GateEvidencePayload, context: GateEvidenceContext, policy: PolicyEvaluation): string[] {
  if (!context.evidenceRoot) return ["evidence archive is missing"];
  let root: string;
  try { root = realpathSync(context.evidenceRoot); }
  catch { return ["evidence archive is unavailable"]; }
  const digests = new Map<string, string>();
  const files = new Map<string, unknown>();
  for (const artifact of payload.artifacts) {
    try {
      const parsed = verifyFile(root, artifact);
      if (parsed !== undefined) files.set(artifact.kind, parsed);
      digests.set(artifact.kind, artifact.sha256);
    } catch {
      return [artifact.kind + " is missing, unsafe, empty, changed or has the wrong SHA-256"];
    }
  }
  if (new Set(digests.values()).size !== digests.size) return ["distinct artifact kinds reuse the same bytes"];
  if (payload.gate === "governance" && !validGovernanceRecovery(
    files.get("recovery-drill-evidence"), payload.releaseCommit, digests, policy,
  )) return ["governance recovery requires a release-bound signed history, key replacement, preserved budget and delayed upgrade"];
  if (payload.gate === "soloSoak" && !validSoak(payload.releaseCommit, files, digests, policy)) {
    return ["release soak needs recovery drills and matching signed host logs for acceleration and 72 measured hours spanning three settlement cycles"];
  }
  const review = payload.externalReview;
  if (review && review.reportSha256 !== (digests.get("external-crypto-review")
      ?? digests.get("external-review-reports") ?? digests.get("external-review")
      ?? digests.get("independent-rebuild-attestation"))) {
    return ["review digest does not match the signed report file"];
  }
  if (payload.gate === "reproducibleArtifacts"
      && !validRebuild(payload.releaseCommit, files, digests, review?.reviewerKeyIds ?? [], context.artifactSha256)) {
    return ["two independent signed rebuilds must match the mainnet archive, manifest and SBOM"];
  }
  if (payload.gate === "proofSystem") {
    const registry = files.get("proof-registry") as ProofRegistryManifest | undefined;
    const evaluated = evaluateProofRegistryManifest(registry);
    if (!registry || evaluated.status !== "reviewed"
        || evaluated.registrySha256 !== evaluateProofRegistryManifest(context.proofRegistry).registrySha256
        || registry.ceremony.transcriptSha256 !== digests.get("ceremony-transcript")
        || registry.review.reportSha256 !== review?.reportSha256
        || registry.review.reviewerKeyIds.some(id => !review.reviewerKeyIds.includes(id))) {
      return ["proof registry, transcript, report and signing reviewers must agree"];
    }
  }
  return [];
}
