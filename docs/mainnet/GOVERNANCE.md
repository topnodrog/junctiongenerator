# Governance rehearsal

A model can suggest an action. Only a signed decision can change the
[offline rehearsal](../../packages/jgc-node/src/config/governance.ts).
Its only output is a simulated state. It cannot pay anyone, change the
running node, install an upgrade, publish a release or approve a gate.

## Authority and limits

Start a new exercise with `rehearseGovernance(limits, "new")`. The caller
pins a signer policy, a total budget, a per-job cap and a positive upgrade
delay in blocks. The first checkpoint commits to those limits, the compiled
version and the rehearsal domain. Use disposable test keys. The checked-in
launch policy has no enrolled signers and cannot start an exercise.

Each observation pairs a separately observed height with canonical JSON
for a signed envelope. Its payload contains `kind` equal to
`jgc-governance-rehearsal`, `schemaVersion` equal to 1, the `previous`
checkpoint, the exact `height` and one `action`. Heights must increase.
Every decision needs the policy threshold, its independent reviewer quota
and a release signer. The new checkpoint binds the payload and the sorted
fingerprints of the verified signers. A launch record or gate approval
uses a different signing domain.

| Action | Effect inside the rehearsal |
| --- | --- |
| `allocate` | Charge positive, whole test units to one job digest once. Both the per-job and cumulative limits apply. |
| `schedule` | Queue the next version and its exact artifact digest. Only one version can be queued. |
| `activate` | Require a second decision for that digest after the delay. A previously activated digest cannot be reused. |
| `pause` | Cancel the queued upgrade and freeze allocations and upgrades. Preserve the budget and past decisions. |
| `rotate` | While paused, replace one key in its existing role and organization. A quorum without the outgoing key must sign. The new key must also sign. Retired keys stay retired. |
| `resume` | Require a fresh decision from the current authorities. Canceled upgrades stay canceled. |

## Reproduce recovery

From `packages/jgc-node` with locked dependencies installed, run
`npm test -- --runTestsByPath src/tests/governance.test.ts`.

The drill loses a key during a planned upgrade, pauses, rotates, replays the
signed history and resumes. It checks that the old key and canceled upgrade
stay unusable and prior allocations still count. For a restart, pass
`{ history, checkpoint }` instead of `"new"`. Keep the trusted checkpoint
apart from the history. Reject missing, reordered or truncated records.
The rehearsal accepts at most 256 decisions of 16 KiB each.

The tests use synthetic heights, units, keys and organizations. Live height
verification, durable checkpoint custody, real signer enrollment, recovery
after losing quorum and independent governance review remain open. Never
reset the history to work around a failed recovery.

## Release recovery evidence

The [gate verifier](../../packages/jgc-node/src/config/gate-artifacts.ts)
replays the `recovery-drill-evidence` file. A test run with local keys cannot
satisfy this check. Start a release exercise with the enrolled public policy
(schema version, network, threshold, minimum independent reviewers and trusted
keys in policy order). Include `release` in the initial limits before signing.

The file is a JSON object with these exact fields.

| Field | Required value |
| --- | --- |
| `kind` | `jgc-governance-recovery/v1` |
| `release` | `commit` is the release commit. `specSha256` and `testsSha256` are the SHA-256 digests of the exact `governance-spec` and `governance-tests` files. |
| `totalUnits`, `perJobUnits`, `delayBlocks` | The original signed limits. |
| `history` | Ordered observations. Each contains just `height` and `signed`, the canonical envelope string. |
| `recoveryCheckpoint` | The checkpoint retained separately immediately after replacing a key while paused. |
| `checkpoint` | The final checkpoint after resumption, another allocation and a delayed upgrade. |

Allocate before the pause. The replacement key must sign both its appointment
and the first decision after recovery, which must resume the exercise. End with
no pending upgrade. Reviewers should compare observations against the original
records and check the archived checkpoints independently. A replay can verify
the decisions but cannot witness a physical outage. Keep the archive private.
Never include private keys, endpoints, names or raw logs. Gate evidence still
needs its own signatures, exact-release CI and an independent review.
