import { verify } from "node:crypto";
import { BLOCKS_PER_EPOCH, getCumulativeSupply } from "../consensus/emission.js";
import { canonicalJson, keyFingerprint } from "../crypto/signed-json.js";
import type { PolicyEvaluation } from "./mainnet-launch-control.js";
import { MAINNET_NETWORK, networkGenesisHash } from "./networks.js";

const minimum = 72 * 60 * 60 * 1000;
const atLeast = (n: unknown, min: number): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= min;
const hash = (s: unknown): s is string => typeof s === "string" && /^(?!0{64})[0-9a-f]{64}$/.test(s);

// Reject extra fields, including host labels or network addresses.
function fields(value: unknown, names: string): boolean {
  const keys = names.split(" ");
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function utc(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const at = Date.parse(value);
  return Number.isFinite(at) && at <= Date.now() && new Date(at).toISOString() === value ? at : NaN;
}

// Host signatures bind this redacted file to the summary. Reviewers still
// inspect the original logs to establish that the drills took place.
function validDrills(file: unknown, summary: string | undefined, points: { height: number; hash: string }[]): boolean {
  const d = file as Record<string, unknown>;
  if (!fields(d, "kind summarySha256 restart restore seedLoss reorg") || d.kind !== "jgc-soak-drills/v1"
      || !hash(summary) || d.summarySha256 !== summary) return false;

  function observed(value: unknown, connected = false): value is { height: number } {
    const tip = value as Record<string, unknown>;
    return fields(tip, "height hash peers") && (connected ? atLeast(tip.peers, 1) : tip.peers === 0)
      && points.some(p => p.height === tip.height && p.hash === tip.hash);
  }

  const loss = d.seedLoss as Record<string, unknown>;
  if (!observed(d.restart) || !observed(d.restore) || !fields(loss, "isolated reconnected")
      || !observed(loss.isolated) || !observed(loss.reconnected, true)
      || loss.reconnected.height <= loss.isolated.height) return false;

  const fork = d.reorg as Record<string, unknown>;
  if (!fields(fork, "height displaced winner replayed tip") || !observed(fork.tip)
      || !atLeast(fork.height, 1) || fork.height > fork.tip.height || !hash(fork.displaced)
      || !hash(fork.winner) || fork.displaced === fork.winner || fork.replayed !== fork.winner) return false;
  // A fork can start between settlements. At a recorded height only the
  // agreed block can win, and neither branch can borrow another height's hash.
  return points.every(p => p.hash !== fork.displaced &&
    (p.height === fork.height ? p.hash === fork.winner : p.hash !== fork.winner));
}

// Per-run keys authenticate the observations. The independent reviewer still
// verifies the host assignments and original drill logs privately.
export function validSoak(
  commit: string, files: Map<string, unknown>, digests: Map<string, string>, policy: PolicyEvaluation,
): boolean {
  const s = files.get("soak-evidence") as Record<string, unknown> | null;
  const keys = files.get("inventory");
  const logs = files.get("soak-log");
  if (!fields(s, "kind releaseCommit headerClock genesisHash proofMode acceleratedHosts acceleratedBlocks elapsedMs checkpoints")
      || s?.kind !== "jgc-release-soak/v1" || s.releaseCommit !== commit || s.headerClock !== "wall"
      || s.genesisHash !== networkGenesisHash(MAINNET_NETWORK) || s.proofMode !== MAINNET_NETWORK.proofMode
      || !atLeast(s.acceleratedHosts, 2) || !atLeast(s.acceleratedBlocks, 100000)
      || !atLeast(s.elapsedMs, minimum) || !Array.isArray(s.checkpoints) || s.checkpoints.length < 4
      || !Array.isArray(keys) || !Array.isArray(logs) || keys.length !== logs.length) return false;
  const points = s.checkpoints;
  const tips = new Set<string>();
  for (const [index, p] of points.entries()) {
    if (!fields(p, "at hosts height hash supplyConserved") || !atLeast(p.hosts, 2) || !atLeast(p.height, 0)
        || p.height % BLOCKS_PER_EPOCH !== BLOCKS_PER_EPOCH - 1
        || (index && p.height !== points[index - 1].height + BLOCKS_PER_EPOCH)
        || !hash(p.hash) || tips.has(p.hash) || p.supplyConserved !== true) return false;
    tips.add(p.hash);
  }

  if (!validDrills(files.get("restore-drill-evidence"), digests.get("soak-evidence"), points)) return false;

  const seen = new Set([...policy.keyById.values()].map(key => key.fingerprint));
  const latest = points.map(() => 0);
  const earliest = points.map(() => Infinity);
  let accelerated = 0, measured = 0, shortest = Infinity;
  let acceleratedTip = "";
  try {
    for (const [i, pem] of keys.entries()) {
      if (typeof pem !== "string" || !fields(logs[i], "payload signatures")) return false;
      const id = keyFingerprint(pem);
      const { payload: p, signatures } = logs[i];
      if (seen.has(id) || !Array.isArray(signatures) || signatures.length !== 1
          || !fields(p, "kind summarySha256 inventorySha256 drillsSha256 accelerated checkpoints")
          || p.kind !== "jgc-soak-host/v1" || p.summarySha256 !== digests.get("soak-evidence")
          || p.inventorySha256 !== digests.get("inventory") || p.drillsSha256 !== digests.get("restore-drill-evidence")
          || !Array.isArray(p.checkpoints)) return false;
      const sig = signatures[0];
      if (!fields(sig, "keyId algorithm signature") || sig.keyId !== id || sig.algorithm !== "Ed25519"
          || typeof sig.signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(sig.signature)) return false;
      const bytes = Buffer.from(sig.signature, "base64");
      if (bytes.toString("base64") !== sig.signature || !verify(null, Buffer.from(canonicalJson(p)), pem, bytes)) return false;
      seen.add(id);

      if (p.accelerated !== null) {
        if (!fields(p.accelerated, "height hash") || p.accelerated.height !== s.acceleratedBlocks
            || !hash(p.accelerated.hash) || (acceleratedTip && p.accelerated.hash !== acceleratedTip)) return false;
        acceleratedTip = p.accelerated.hash;
        accelerated++;
      }
      if (!p.checkpoints.length && p.accelerated !== null) continue;
      if (p.checkpoints.length !== points.length) return false;
      let previous = 0, elapsed = -1;
      for (const [j, row] of p.checkpoints.entries()) {
        if (!fields(row, "at elapsedMs height hash utxoAtoms pendingAtoms")) return false;
        const at = utc(row.at);
        if (!(at > previous) || !atLeast(row.elapsedMs, elapsed + 1) || (!j && row.elapsedMs !== 0)
            || row.height !== points[j].height || row.hash !== points[j].hash
            // Every checkpoint follows settlement, when the pending pool resets.
            || row.pendingAtoms !== "0" || row.utxoAtoms !== String(getCumulativeSupply(row.height + 1))) return false;
        earliest[j] = Math.min(earliest[j], at);
        latest[j] = Math.max(latest[j], at);
        previous = at;
        elapsed = row.elapsedMs;
      }
      shortest = Math.min(shortest, elapsed);
      measured++;
    }
  } catch { return false; }
  return accelerated === s.acceleratedHosts && measured >= 2 && shortest === s.elapsedMs
    && earliest.at(-1)! - latest[0] >= minimum
    && points.every((p, i) => p.hosts === measured && utc(p.at) === latest[i]
      && (i === 0 || earliest[i] > latest[i - 1]));
}
