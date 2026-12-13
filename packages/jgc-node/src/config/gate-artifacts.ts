import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { BLOCKS_PER_EPOCH } from "../consensus/emission.js";
import { evaluateProofRegistryManifest, type ProofRegistryManifest } from "../crypto/proof-registry.js";
import { MAINNET_NETWORK, networkGenesisHash } from "./networks.js";
import type { GateArtifact, GateEvidencePayload } from "./mainnet-launch-control.js";

export interface GateEvidenceContext {
  readonly evidenceRoot?: string;
  readonly proofRegistry?: unknown;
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
  const json = artifact.kind === "proof-registry" || artifact.kind === "soak-evidence";
  if (!before.isFile() || before.size === 0n || (json && before.size > 2_097_152n)) throw Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const check = () => {
      const stat = fstatSync(fd, { bigint: true });
      if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino
          || stat.size !== before.size || stat.mtimeNs !== before.mtimeNs) throw Error();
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

// Sanity checks on signed observations. Operators must still inspect the logs,
// verify distinct hosts and reproduce the drills before signing the report.
function validSoak(value: unknown, commit: string): boolean {
  const s = value as Record<string, unknown> | null;
  const minimum = 72 * 60 * 60 * 1000;
  const atLeast = (n: unknown, min: number) => typeof n === "number" && Number.isSafeInteger(n) && n >= min;
  if (s?.kind !== "jgc-release-soak/v1" || s.releaseCommit !== commit || s.headerClock !== "wall"
      || s.genesisHash !== networkGenesisHash(MAINNET_NETWORK) || s.proofMode !== MAINNET_NETWORK.proofMode
      || !atLeast(s.acceleratedHosts, 2) || !atLeast(s.acceleratedBlocks, 100000)
      || !atLeast(s.elapsedMs, minimum) || !Array.isArray(s.checkpoints) || s.checkpoints.length < 4) return false;
  let height = -1;
  let time = 0;
  const tips = new Set<string>();
  for (const point of s.checkpoints) {
    const at = typeof point?.at === "string" && point.at.endsWith("Z") ? Date.parse(point.at) : NaN;
    if (!Number.isFinite(at) || at <= time || at > Date.now() || !atLeast(point.hosts, 2)
        || !atLeast(point.height, 0) || point.height % BLOCKS_PER_EPOCH !== BLOCKS_PER_EPOCH - 1
        || (height >= 0 && point.height !== height + BLOCKS_PER_EPOCH)
        || typeof point.hash !== "string" || !/^(?!0{64})[0-9a-f]{64}$/.test(point.hash) || tips.has(point.hash)
        || point.supplyConserved !== true) return false;
    time = at;
    height = point.height;
    tips.add(point.hash);
  }
  return time - Date.parse(s.checkpoints[0].at) >= minimum;
}

/** Only called after validating signatures and the exact artifact kinds. */
export function verifyGateFiles(payload: GateEvidencePayload, context: GateEvidenceContext): string[] {
  if (!context.evidenceRoot) return ["evidence archive is missing"];
  let root: string;
  try { root = realpathSync(context.evidenceRoot); }
  catch { return ["evidence archive is unavailable"]; }
  const digests = new Map<string, string>();
  let registry: ProofRegistryManifest | undefined;
  for (const artifact of payload.artifacts) {
    try {
      const parsed = verifyFile(root, artifact);
      if (artifact.kind === "proof-registry") registry = parsed as ProofRegistryManifest;
      if (artifact.kind === "soak-evidence" && !validSoak(parsed, payload.releaseCommit)) {
        return ["release soak needs multi-host acceleration and 72 measured hours spanning three settlement cycles"];
      }
      digests.set(artifact.kind, artifact.sha256);
    } catch {
      return [artifact.kind + " is missing, unsafe, empty, changed or has the wrong SHA-256"];
    }
  }
  if (new Set(digests.values()).size !== digests.size) return ["distinct artifact kinds reuse the same bytes"];
  const review = payload.externalReview;
  if (review && review.reportSha256 !== (digests.get("external-crypto-review")
      ?? digests.get("external-review-reports") ?? digests.get("external-review"))) {
    return ["review digest does not match the signed report file"];
  }
  if (payload.gate === "proofSystem") {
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
