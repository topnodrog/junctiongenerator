# Prompt for the next chat

Copy the following into the new chat.

> Continue Junction Generator from the current `origin/main` in `C:\dev\JunctionGenerator`. Read `AGENTS.md`, preserve existing local edits and check GitHub for open PRs and failed checks first. Use [the ten-gate handoff](REMAINING_GATES_HANDOFF.md), [the machine-readable status](gate-status.json) and [the signed closure protocol](GATE_CLOSURE_PROTOCOL.md). From `packages/jgc-node`, run `npm ci`, `npm run gates:status` and `npm run mainnet:launch -- --assert-blocked` to establish today's baseline.
>
> First prepare a patched Windows testnet ZIP from merged source and verify that its bundled WebSocket dependency is 8.23.1 or a reviewed successor. Keep the old RC1 unpublished. Produce a fresh checksum and repeat a wallet-free independent Windows sync from genesis, offline restart at a pinned block hash, then reconnect. Record the exact source commit, ZIP digest and runner evidence. Use an operator-controlled stable WSS address for broad distribution. Keep recovery words offline and private node status on loopback. Use the self-hosted kit. Do not use Fly. The prior [Windows acceptance](https://github.com/topnodrog/junctiongenerator/actions/runs/47566884659/job/145820547606) identifies the older ZIP.
>
> For useful compute, prove one independent participant completes real work, receives an accepted receipt and sees a newly produced testnet block. Then trace funded job authorization, settlement, cancellation, restart and chain reorganization. See [assigned work](ASSIGNED_WORK.md) and the `usefulServices` row in the handoff. Keep testnet receipts, historical observer sync and paid work distinguishable in release notes.
>
> For operations, use [the solo-soak guide](../../packages/jgc-node/docs/SOLO-SOAK.md) and [the rehearsal PR](https://github.com/topnodrog/junctiongenerator/pull/87). Five local nodes completed 1,000 blocks, including a partition at 500 and full recovery. The 100,000-block accelerated rehearsal and release-specific multi-host real-cadence soak, restart, seed-loss, restore and reorganization evidence remain. Record measured elapsed time and each host's final checkpoint.
>
> For mainnet, ten engineering gates remain open: proof system, post-quantum security, payment privacy, useful services, governance, permissionless production, validator economics, reproducible artifacts, soak and independent security review. Deterministic consensus and peer authentication pass their engineering baselines. All twelve need release-bound signed evidence. Use [the two-machine build comparison](https://github.com/topnodrog/junctiongenerator/actions/runs/47647321390/job/146075480191) as the starting point for release engineering. Obtain independent reviewers, reviewed production keys, and signed rebuilds for an actual mainnet candidate. For privacy and economics, read [the PQ evaluation](PQ_BACKEND_EVALUATION.md), [the shielded-payments design](SHIELDED_PAYMENTS_V3_DESIGN.md) and [the genesis allocation decision](PREMINE_FUNDING_DECISION.md). Preserve mainnet launch guards and bring unresolved economic decisions to the owner.
>
> Pick the highest-impact verifiable blocker and implement, test and deliver it through GitHub. Report actual evidence, remaining dependencies and any decisions needed from independent people.

## Historical handoff from September 2026

# Mainnet continuation handoff

Updated 2026-09-13 after PQ verifier hardening. Start with AGENTS.md and
[REMAINING_GATES_HANDOFF.md](REMAINING_GATES_HANDOFF.md). That document contains
all ten remaining gates, acceptance criteria, implementation entry points,
recommended sequencing, verification commands and workspace hygiene.

## Current delivery

PR #53: https://github.com/topnodrog/junctiongenerator/pull/53
Implementation pushed: 56c2d717f3b92a3c022411642d10c04b3a9370ea.
Recheck current branch, PR merge state and CI; this is a snapshot.

The privacy/quantum work now includes a versioned requirements draft, claim
audit, pinned Triton VM 8.0.0 balance-proof experiment, bounded offline envelope,
saved proof, process deadline/isolation tests, verifier-only measurements and
dependency/advisory evidence. Local tests and release checks passed. See
[PQ_BACKEND_EVALUATION.md](PQ_BACKEND_EVALUATION.md) and
[SHIELDED_PAYMENTS_V3_DESIGN.md](SHIELDED_PAYMENTS_V3_DESIGN.md).

## Hard boundaries and next step

No launch gate was cleared. Only peerAuthentication and deterministicConsensus
remain satisfied. The mainnet candidate still declares strict-groth16-v1; the
research receipts remain simulation-only. The balance proof has no ownership,
notes, nullifiers or encryption and cannot authorize payments or rewards.

Next: obtain version-specific quantum/ZK evidence, resolve dependency distribution
requirements and review the concrete payment construction before implementation.
The available Triton audit targets 0.42.1, not 8.0.0. Locked twenty-first and
bfieldcodec_derive declare GPL-2.0; the top-level Triton license is insufficient
to resolve distribution. A zero-known-advisory scan is not cryptographic review.

While review is pending, the full handoff identifies useful-services settlement,
reproducible artifacts and candidate-only proposer/economics work that can
advance without pretending the privacy or quantum gates are complete.

Preserve unrelated untracked files and the published pilot. Finish scoped work
with verification, a commit/push and a PR. Do not infer authorization to merge
PR #53, waive gates or activate a valuable network.
