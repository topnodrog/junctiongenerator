import { generateKeyPairSync } from "node:crypto";
import { GOVERNANCE_DRILL, rehearseGovernance, type GovernanceLimits, type Observation } from "../config/governance.js";
import {
  canonicalJson, evaluateLaunchPolicy, keyFingerprint, signPayload, verifyEnvelope, type TrustedKey,
} from "../config/mainnet-launch-control.js";
import { assertMainnetLaunchAllowed, MAINNET_READINESS } from "../config/mainnet-readiness.js";
import { MAINNET_NETWORK } from "../config/networks.js";

function signer(keyId: string, role: TrustedKey["role"] = "release-signer") {
  const pair = generateKeyPairSync("ed25519");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const secret = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const key = { keyId, role, publicKeyPem, fingerprint: keyFingerprint(publicKeyPem),
    organization: role === "release-signer" ? "fixture-team" : keyId };
  return { key, sign: (payload: unknown) => signPayload(payload, secret, keyId) };
}

const primary = signer("release-a"), backup = signer("release-b"), replacement = signer("release-a");
const outside = signer("review-a", "independent-reviewer"), additional = signer("review-b", "independent-reviewer");
const limits: GovernanceLimits = {
  totalUnits: 10, perJobUnits: 6, delayBlocks: 4,
  policy: { schemaVersion: 1, network: MAINNET_NETWORK.chainId, threshold: 2, minIndependentReviewers: 1,
    trustedKeys: [primary, backup, outside, additional].map(s => s.key) },
};
const allocate = (job = "a", units = 6) => ({ type: "allocate", job: job.repeat(64), units });
const artifact = "12".repeat(32), version = MAINNET_NETWORK.consensusVersion;
const schedule = { type: "schedule", version: version + 1, artifact };
const activate = { type: "activate", artifact };
const pause = { type: "pause" }, resume = { type: "resume" };
const rotate = { type: "rotate", keyId: primary.key.keyId, publicKeyPem: replacement.key.publicKeyPem };

function trial(rules = limits) {
  const drill = rehearseGovernance(rules, "new"), history: Observation[] = [];
  const make = (action: object, height: number, keys = [primary, outside]) => {
    const payload = { kind: GOVERNANCE_DRILL, schemaVersion: 1, previous: drill.status().checkpoint, height, action };
    return { height, signed: canonicalJson({ payload, signatures: keys.map(k => k.sign(payload)) }) };
  };
  const apply = (...args: Parameters<typeof make>) => {
    const event = make(...args);
    const status = drill.review(event);
    history.push(event);
    return status;
  };
  return { ...drill, make, apply, history };
}

describe("offline governance authority", () => {
  it("requires trusted limits, a project signer and independent approval", () => {
    const rules = structuredClone(limits);
    const t = trial(rules), start = t.status();
    rules.totalUnits = 100;
    rules.policy = { ...rules.policy, trustedKeys: [] };
    expect(() => trial(rules)).toThrow(/limits/);
    for (const edit of [{ perJobUnits: 11 }, { delayBlocks: 0 }, { totalUnits: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(() => trial({ ...limits, ...edit })).toThrow(/limits/);
    }
    for (const keys of [[], [primary], [primary, primary], [primary, backup], [outside, additional], [replacement, outside]]) {
      expect(() => t.apply(allocate(), 1, keys)).toThrow(/quorum/);
    }
    const strict = trial({ ...limits, policy: { ...limits.policy, threshold: 3, minIndependentReviewers: 2 } });
    expect(() => strict.apply(allocate(), 1, [primary, backup, outside])).toThrow(/quorum/);
    expect(strict.apply(allocate(), 1, [primary, additional, outside]).spent).toBe(6);
    expect(t.status()).toEqual(start);
  });

  it("gives neither a model nor a signed majority an arbitrary command or launch capability", () => {
    const t = trial();
    for (const action of [{ type: "start-mainnet" }, { type: "approve-gate" }, { type: "transfer" },
      { type: "run" }, { ...pause, command: "deploy" }, { ...allocate(), policy: {} }]) {
      expect(() => t.apply(action, 1)).toThrow();
    }
    const envelope = JSON.parse(t.make(allocate(), 1).signed);
    for (const kind of ["jgc-gate-evidence", "jgc-mainnet-launch-record"]) {
      expect(verifyEnvelope(envelope, evaluateLaunchPolicy(limits.policy), kind).valid).toBe(false);
    }
    expect(t.status().count).toBe(0);
    expect(MAINNET_READINESS.gates.governance).toBe(false);
    expect(() => assertMainnetLaunchAllowed()).toThrow(/blocked/);
  });

  it("limits each job once, counts cumulative units and preserves the budget through a pause", () => {
    const t = trial();
    for (const amount of [0, -1, 0.5, 7, 2 ** 53]) expect(() => t.apply(allocate("a", amount), 1)).toThrow(/budget/);
    expect(t.apply(allocate(), 1).spent).toBe(6);
    expect(() => t.apply(allocate("a", 1), 2)).toThrow(/budget/);
    t.apply(pause, 2);
    expect(() => t.apply(allocate("b", 1), 3)).toThrow(/pause/);
    t.apply(resume, 3);
    expect(() => t.apply(allocate("b", 5), 4)).toThrow(/budget/);
    expect(t.apply(allocate("b", 4), 4).spent).toBe(10);
    expect(() => t.apply(allocate("c", 1), 5)).toThrow(/budget/);
  });

  it("binds the exact next artifact to a delay and a second quorum at an observed height", () => {
    const t = trial();
    expect(() => t.apply({ ...schedule, version: version + 2 }, 8)).toThrow(/upgrade/);
    const planned = t.apply(schedule, 8);
    expect(planned.scheduled?.earliest).toBe(12);
    planned.scheduled!.earliest = 9;
    expect(() => t.apply(schedule, 9)).toThrow(/upgrade/);
    expect(() => t.apply(activate, 11)).toThrow(/unavailable/);
    expect(() => t.review({ ...t.make(activate, 12), height: 9 })).toThrow(/height/);
    expect(() => t.apply({ ...activate, artifact: "32".repeat(32) }, 12)).toThrow(/unavailable/);
    expect(() => t.apply(activate, 12, [primary])).toThrow(/quorum/);
    expect(t.apply(activate, 12)).toMatchObject({ version: version + 1, activeArtifact: artifact });
    expect(() => t.apply({ ...schedule, version: version + 2 }, 13)).toThrow(/upgrade/);
    expect(MAINNET_NETWORK.consensusVersion).toBe(version);
  });

  it("recovers a lost key while paused, cancels queued upgrades and keeps old keys retired after replay", () => {
    const t = trial(), alternate = [backup, outside], rotated = [replacement, outside];
    t.apply(allocate(), 1);
    t.apply(schedule, 2);
    expect(() => t.apply(rotate, 3, [...alternate, replacement])).toThrow(/pause/);
    t.apply(pause, 3, alternate);
    expect(() => t.apply(rotate, 4, alternate)).toThrow(/also sign/);
    expect(() => t.apply(rotate, 4, rotated)).toThrow(/quorum/);
    expect(() => t.apply(rotate, 4, [...alternate, primary])).toThrow(/quorum/);
    t.apply(rotate, 4, [...alternate, replacement]);
    expect(() => t.apply(resume, 5)).toThrow(/quorum/);
    expect(() => t.apply({ ...rotate, publicKeyPem: primary.key.publicKeyPem }, 5, [...alternate, primary])).toThrow(/reuse/);
    const saved = { history: t.history, checkpoint: t.status().checkpoint };
    const restored = rehearseGovernance(limits, JSON.parse(JSON.stringify(saved)));
    expect(restored.status()).toEqual(t.status());
    expect(() => restored.review(t.make(resume, 5))).toThrow(/quorum/);
    expect(restored.review(t.make(resume, 5, rotated))).toEqual(t.apply(resume, 5, rotated));
    expect(() => restored.review(t.make(activate, 6, rotated))).toThrow(/unavailable/);
    expect(() => restored.review(t.make(allocate("a", 1), 6, rotated))).toThrow(/budget/);
    expect(restored.review(t.make(allocate("b", 4), 6, rotated)).spent).toBe(10);
  });

  it("rejects changes to signed content, policy substitution, rollback and reordering", () => {
    const t = trial(), first = t.make(allocate(), 1);
    expect(() => t.review({ ...first, signed: first.signed.replace('"units":6', '"units":3') })).toThrow(/quorum/);
    for (const signed of ["{", " ".repeat(16385), first.signed + " ", first.signed.replace('"height":1', '"height":1,"height":1')]) {
      expect(() => t.review({ height: 1, signed })).toThrow();
    }
    expect(() => trial({ ...limits, totalUnits: 11 }).review(first)).toThrow(/checkpoint/);
    t.apply(allocate(), 1);
    expect(() => t.review(first)).toThrow(/checkpoint/);
    expect(() => t.apply(pause, 1)).toThrow(/height/);
    expect(t.status().checkpoint).toBe(trial().apply(allocate(), 1, [outside, primary]).checkpoint);
    const { checkpoint } = t.apply(pause, 2);
    for (const saved of [undefined, null, {}, { checkpoint, history: "missing" }]) {
      expect(() => rehearseGovernance(limits, saved as never)).toThrow(/recovery record/);
    }
    for (const history of [t.history.slice(0, 1), [...t.history].reverse(), [...t.history, first]]) {
      expect(() => rehearseGovernance(limits, { history, checkpoint })).toThrow(/checkpoint/);
    }
  });
});
