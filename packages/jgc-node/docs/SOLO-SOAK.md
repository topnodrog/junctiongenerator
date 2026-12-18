# Solo multi-node soak

`solo-soak` runs a local line of JGC nodes connected by loopback WebSockets. The first node admits two simnet contributions per height through the local participant API, builds a candidate from its live chain state and submits it through normal block validation. The rehearsal leaves a half-second pause between production attempts to give the connected nodes time to validate and relay. Elapsed time is measured on the host.

For a run with at least two nodes and two blocks, all nodes must agree on the split height and hash before the tail connection closes. The producer then advances the connected nodes to the requested tip. The tail must still have zero peers and retain its split hash before reconnecting. The run succeeds when the tail reconnects to its neighbor and all nodes agree on the final height and hash. Catch-up can take multiple sync batches. It fails after 30 seconds without progress or after a total allowance of 30 seconds plus one second per missing block.

From `packages/jgc-node`, run the default 1,000-block, five-node rehearsal:

```text
npm run solo-soak
```

For a shorter partition check or the original wall-clock attempt, run

```text
npm run solo-soak -- --blocks 96 --nodes 5 --output .tmp/solo-soak/96.json
npm run solo-soak -- --blocks 100000 --nodes 5 --output .tmp/solo-soak/100k.json
```

The fixed simulated miners can fall below the difficulty target after fast retarget windows. A rejected block stops the run. Keep that failure. To test long-history storage, validation and catch-up separately, use the explicit fixture clock.

```text
npm run solo-soak -- --blocks 100000 --nodes 5 --fixture-time --output .tmp/solo-soak/fixture-100k.json
```

The fixture has a separate genesis and synthetic header dates spaced 600 seconds apart. Both modes measure actual elapsed time with a monotonic clock and keep the same validation, half-second production pause and peer limits. A fixture run cannot replace the wall-clock command or the real-cadence gate. Beyond 5,000 total block copies, allow about 20 GiB of scratch disk for five 100,000-block histories. Each node keeps a separate file and checks each body on read. Normal shutdown removes the files.

The JSON records the clock mode, genesis hash, elapsed time, split and isolated tip hashes, isolated peer count and final tip of each node. One-node or one-block runs have no partition and report `partition.exercised: false`. A 100,000-block request takes at least about 14 hours at the configured pace plus catch-up. Only a completed run supplies evidence for its requested height.

This is an accelerated, single-host simnet rehearsal with simulated work and zero-value transactions. The mainnet soak gate still requires release-specific real-cadence observations, restart and restore drills, reorg evidence and independent hosts. The rehearsal uses no wallet or public seed.

## December 13 wall-clock failure

The five-node, 100,000-block attempt at `56be77b263dab9a5ffa0c043691bfadd8887019e` ran from 08:40:34 to 09:34:33 UTC on one Windows host. The last accepted height was 6,048. The next block failed normal consensus with `INSUFFICIENT_TFLOPS`. The two simulated contributors supplied 1,050 against a decoded target of 3,999.997952. No split, reconnect or completion is claimed.

| Retarget height | Observed interval in seconds | Next target, rounded |
| ---: | ---: | ---: |
| 2,016 | 16,016,311 | 250 |
| 4,032 | 1,085 | 1,000 |
| 6,048 | 1,077 | 4,000 |

The reference window is 1,209,600 seconds. Fast production repeatedly increased difficulty. The local log SHA-256 is `03232c445427eff2ad88379256ae5afdf34bb11f53c1d47c3b7a95568c8b2b3a`. It contains local paths and simulated identities and stays private. This digest is a comparison point for the operator. The failure can be tested with the wall-clock command above. Exact header hashes and measured intervals vary.

## Completed 100,000-block fixture

The [original summary](../../../docs/evidence/solo-soak.json) is from
[14fe84c](https://github.com/topnodrog/junctiongenerator/commit/14fe84ceb2b7952ae30851ef4b61ac0b686fbaf1).
Five node instances shared **one process on one Windows host** from 13 December 2026 at 08:44:39
to 14 December at 01:08:13 UTC. The monotonic timer measured 59,013.816 seconds.
The header clock was synthetic. The WASM loader fell back to its simulation-only
JavaScript stub at startup. The contributions used signed research receipts.
This exercise did not verify production proofs.

After all five agreed at height 50,000, the isolated node retained that hash
and had zero peers. Four nodes reached 100,000. The fifth then accepted
50,001 through 100,000 in order. All five ended at
`51af9d368a660bf31b3ca7e8f9c1a17440b379b100932d7c9002303d749f8b96`.
The private log has 500,000 block acceptance lines, five per height, with
matching 16-character hash prefixes. The summary records full checkpoint
hashes. This demonstrates local partition recovery only. The wall-clock
failure above remains open.

| SHA-256 | Digest |
| --- | --- |
| Public JSON, original LF bytes | `5adbad172446e5266b1cc4676480ab948056a3423444f71bb3ee2e927a715bf3` |
| Private log, retained locally | `b5f3ba7b135c014ff12318bb3ad33c2eddac4494121927d4844022897e93760a` |

For a repeat at that revision, run `npm ci`, `npm run build` and
`node --max-old-space-size=2560 dist/scripts/solo-soak.js --blocks 100000 --nodes 5 --fixture-time --output .tmp/solo-soak/repeat.json`.
Check the partition, isolation, reconnect and final tips in the new report.
Run times and file digests will differ. The digests let reviewers check
file integrity. Host independence and production proofs remain unverified.

## Measured default run

On December 6, 2026, five local nodes produced 1,000 simnet blocks in 593.519 seconds. The isolated tail stayed at block 500 with zero peers and retained the split hash `8c5489d551908a0e524992f00abf11d201dda0d844871bb3d586d3703189a510`. After reconnection, all five reported block 1,000 with hash `817729c76822bac7581cf15a6d39ba8070ad3661750eeb3fe3632eef5094eff9`. The operator's saved `.tmp/solo-soak/merged-1000.json` has SHA-256 `c218e2d7d25ed3789a282f305e98dc5bd1246cfe77a7f3eab1129f940ac32983`.
