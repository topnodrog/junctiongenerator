/** Offline authority rehearsal. No wallet, deployment, gate or consensus writes. */
import {
  canonicalJson, evaluateLaunchPolicy, keyFingerprint, sha256Canonical, verifyEnvelope,
  type LaunchPolicy, type SignedEnvelope,
} from "./mainnet-launch-control.js";
import { MAINNET_NETWORK } from "./networks.js";

export const GOVERNANCE_DRILL = "jgc-governance-rehearsal";

export interface GovernanceLimits {
  policy: LaunchPolicy;
  totalUnits: number;
  perJobUnits: number;
  delayBlocks: number;
}

type Action =
  | { type: "allocate"; job: string; units: number }
  | { type: "schedule"; version: number; artifact: string }
  | { type: "activate"; artifact: string }
  | { type: "pause" | "resume" }
  | { type: "rotate"; keyId: string; publicKeyPem: string };

export interface GovernanceProposal {
  kind: typeof GOVERNANCE_DRILL;
  schemaVersion: 1;
  previous: string;
  height: number;
  action: Action;
}

export interface Observation {
  /** Supplied by the observer, independently of the signed proposal. */
  height: number;
  signed: string;
}

type Decision = SignedEnvelope<GovernanceProposal>;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const digest = (s: string) => typeof s === "string" && /^(?!0{64})[a-f0-9]{64}$/.test(s);

function fields(value: object, names: string): void {
  const keys = names.split(" ");
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(k => !Object.hasOwn(value, k))) throw Error("Unexpected governance fields");
}

function parse(signed: string): Decision {
  if (typeof signed !== "string" || Buffer.byteLength(signed) > 16_384) throw Error("Invalid decision size");
  let decision: Decision;
  try {
    decision = JSON.parse(signed);
    if (canonicalJson(decision) !== signed) throw Error();
  } catch { throw Error("Expected canonical governance JSON"); }
  fields(decision, "payload signatures");
  fields(decision.payload, "kind schemaVersion previous height action");
  if (!Array.isArray(decision.signatures)) throw Error("Expected signatures");
  for (const signature of decision.signatures) fields(signature, "keyId algorithm signature");
  return decision;
}

function quorum(policy: LaunchPolicy, decision: Decision) {
  const result = verifyEnvelope(decision, evaluateLaunchPolicy(policy), GOVERNANCE_DRILL,
    policy.threshold, policy.minIndependentReviewers);
  if (!result.valid || !result.signers.some(k => k.role === "release-signer")) throw Error("Governance quorum required");
  return result.signers.map(k => k.fingerprint).sort();
}

/** Pin limits and any saved checkpoint separately from the proposed or restored records. */
export function rehearseGovernance(limits: GovernanceLimits, saved: "new" | { history: Observation[]; checkpoint: string }) {
  const charter = structuredClone(limits);
  const { totalUnits, perJobUnits, delayBlocks } = charter;
  let policy = charter.policy;
  if (!evaluateLaunchPolicy(policy).valid || !positive(delayBlocks) || !Number.isSafeInteger(totalUnits) ||
      !Number.isSafeInteger(perJobUnits) || perJobUnits < 0 || perJobUnits > totalUnits) throw Error("Invalid governance limits");

  const usedKeys = new Set(policy.trustedKeys.map(k => k.fingerprint));
  const jobs = new Set<string>(), activated = new Set<string>();
  let version = MAINNET_NETWORK.consensusVersion;
  let checkpoint = sha256Canonical({ kind: GOVERNANCE_DRILL, schemaVersion: 1, version, charter });
  let height = 0, spent = 0, count = 0, paused = false;
  let activeArtifact: string | undefined;
  let scheduled: { version: number; artifact: string; earliest: number } | undefined;

  function status() {
    return { checkpoint, height, spent, count, paused, version, activeArtifact, scheduled: structuredClone(scheduled) };
  }

  function review({ height: observed, signed }: Observation) {
    if (count >= 256) throw Error("Rehearsal full");
    const decision = parse(signed);
    const { payload, signatures } = decision;
    if (payload.previous !== checkpoint || !positive(observed) || observed <= height || payload.height !== observed) {
      throw Error("Wrong governance checkpoint or height");
    }
    const action = payload.action;
    if (!action || paused !== (action.type === "resume" || action.type === "rotate")) throw Error("Wrong pause state");

    // The old quorum must still hold without the key being replaced.
    const rotate = action.type === "rotate";
    const retained = rotate ? signatures.filter(s => s.keyId !== action.keyId) : signatures;
    let signers = quorum(policy, { payload, signatures: retained });
    switch (action.type) {
      case "allocate":
        fields(action, "type job units");
        if (!digest(action.job) || jobs.has(action.job) || !positive(action.units) ||
            action.units > perJobUnits || action.units > totalUnits - spent) throw Error("Invalid budget allocation");
        jobs.add(action.job);
        spent += action.units;
        break;
      case "schedule":
        fields(action, "type version artifact");
        if (scheduled || action.version !== version + 1 || !digest(action.artifact) || activated.has(action.artifact) ||
            !positive(observed + delayBlocks)) throw Error("Invalid upgrade proposal");
        scheduled = { version: action.version, artifact: action.artifact, earliest: observed + delayBlocks };
        break;
      case "activate":
        fields(action, "type artifact");
        if (!scheduled || observed < scheduled.earliest || action.artifact !== scheduled.artifact) {
          throw Error("Upgrade unavailable");
        }
        version = scheduled.version;
        activeArtifact = scheduled.artifact;
        activated.add(activeArtifact);
        scheduled = undefined;
        break;
      case "pause":
      case "resume":
        fields(action, "type");
        paused = action.type === "pause";
        scheduled = undefined;
        break;
      case "rotate": {
        fields(action, "type keyId publicKeyPem");
        if (typeof action.keyId !== "string" || typeof action.publicKeyPem !== "string") throw Error("Invalid replacement key");
        const fingerprint = keyFingerprint(action.publicKeyPem);
        if (usedKeys.has(fingerprint)) throw Error("Cannot reuse an authority key");
        const trustedKeys = policy.trustedKeys.map(k => k.keyId === action.keyId
          ? { ...k, fingerprint, publicKeyPem: action.publicKeyPem } : k);
        const replacement = { ...policy, trustedKeys };
        signers = quorum(replacement, decision);
        if (!signers.includes(fingerprint)) throw Error("Replacement key must also sign");
        policy = replacement;
        usedKeys.add(fingerprint);
        break;
      }
      default: throw Error("Action outside governance authority");
    }
    checkpoint = sha256Canonical({ payload, signers });
    height = observed;
    count++;
    return status();
  }

  if (saved !== "new") {
    if (!saved || !Array.isArray(saved.history) || saved.history.length > 256 || !digest(saved.checkpoint)) {
      throw Error("Invalid governance recovery record");
    }
    for (const event of saved.history) review(event);
    if (checkpoint !== saved.checkpoint) throw Error("Governance history does not match the saved checkpoint");
  }
  return { review, status };
}
