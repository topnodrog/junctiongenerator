# Solo multi-node soak

`solo-soak` runs a local line of JGC nodes connected by loopback WebSockets. The first node admits two simnet contributions per height through the local participant API, builds a candidate from its live chain state and submits it through normal block validation. The rehearsal leaves a half-second pause between production attempts to give the connected nodes time to validate and relay. Elapsed time is measured on the host.

For a run with at least two nodes and two blocks, all nodes must agree on the split height and hash before the tail connection closes. The producer then advances the connected nodes to the requested tip. The tail must still have zero peers and retain its split hash before reconnecting. The run succeeds when the tail reconnects to its neighbor and all nodes agree on the final height and hash. Catch-up can take multiple sync batches. It fails after 30 seconds without progress or after a total allowance of 30 seconds plus one second per missing block.

From `packages/jgc-node`, run the default 1,000-block, five-node rehearsal:

```text
npm run solo-soak
```

For a shorter partition check, or an attempt at the planned accelerated rehearsal ceiling:

```text
npm run solo-soak -- --blocks 96 --nodes 5 --output .tmp/solo-soak/96.json
npm run solo-soak -- --blocks 100000 --nodes 5 --output .tmp/solo-soak/100k.json
```

The JSON records the elapsed time, split and isolated tip hashes, isolated peer count and final tip of each node. One-node or one-block runs have no partition and report `partition.exercised: false`. A 100,000-block request takes at least about 14 hours at the configured pace. Only a completed run supplies evidence for its requested height.

This is an accelerated, single-host simnet rehearsal with simulated work and zero-value transactions. The mainnet soak gate still requires release-specific real-cadence observations, restart and restore drills, reorg evidence and independent hosts. The rehearsal uses no wallet or public seed.

## Check the report

Use each option once. Both `--blocks 96` and `--blocks=96` work. A missing,
unknown or repeated option fails before the run. The default output is a
new file under `.tmp/solo-soak`. An explicit `--output` must be unused.
An interruption can leave an empty or incomplete file. Keep it separate
and use another name for the next attempt.

Match the printed SHA-256 to the file. Check the requested height and
node count, the process exit code, and the final tips. Require exit zero,
`outcome: "passed"` and agreement at the requested height. For a partition
test also require a disconnected tail at the split hash and a successful
reconnect. A shorter run only covers its own height.

A failed run exits nonzero. A `jgc-solo-soak-failure/v1` record lists the
phase and last observed tips. A rejected candidate also records its height
and offered and required work in millionths of a simulated unit.
`producerWindows` uses accepted block timestamps. The first interval
starts at genesis, so use `elapsedMs` for the duration of this run.
Keep raw logs private. A checksum alone cannot authenticate an operator
or close a gate.

## Measured recovery and stopping point

On December 28, 2026 we tested [71dd9dc](https://github.com/topnodrog/junctiongenerator/commit/71dd9dc20c87e939e61ea6d825bae8eb4272fd5d)
with the original clock and work limits. Both runs used five nodes on one host.

| Requested blocks | Observed result |
| ---: | --- |
| 2,017 | [All five matched](../../../docs/evidence/solo-soak/2017.json) after 1,200.441 seconds. The isolated node kept block 1,008 with zero peers and recovered the missing 1,009 blocks. All five recorded 14 settlements. |
| 6,049 | Five nodes matched at 3,024 before isolation. Four reached 6,048. The next block failed with `INSUFFICIENT_TFLOPS`. No recovery or successful completion is claimed. |

The second run measured difficulty windows of 17,310,618 seconds from
genesis, then 1,072 and 1,072 seconds. The required work rose from
249.999872 to 999.999488 to 3,999.997952. The simulated pair supplied
1,050. This prevents a 100,000-block pass at that pace. Keep the rejection
and measured intervals when reporting a repeat. The hashes and timings vary.

The 2,017-block JSON has SHA-256
`4c7822d5664468a5cde7d582239ce30c7a9b824fc422001b408ef89ccdf3b063`.
The private failure log has SHA-256
`bb431da373f8f9b4c703b67875aeb6519ef723177b534ce359780c54ea115e80`.
The digest lets the operator check the retained file. Outside reviewers
can repeat both commands with the corresponding `--blocks` values.

The isolated node here stays idle. To check two branches that both grew
while separated, use the [guide recovery drill](../../../docs/evidence/guide-pilot/README.md#recover-after-a-split).

## Measured default run

On December 6, 2026, five local nodes produced 1,000 simnet blocks in 593.519 seconds. The isolated tail stayed at block 500 with zero peers and retained the split hash `8c5489d551908a0e524992f00abf11d201dda0d844871bb3d586d3703189a510`. After reconnection, all five reported block 1,000 with hash `817729c76822bac7581cf15a6d39ba8070ad3661750eeb3fe3632eef5094eff9`. The operator's saved `.tmp/solo-soak/merged-1000.json` has SHA-256 `c218e2d7d25ed3789a282f305e98dc5bd1246cfe77a7f3eab1129f940ac32983`.
