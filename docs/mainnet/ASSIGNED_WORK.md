> **Implementation record (2026-09-13; reviewed 2026-11-03).** The bounded
> assigned-work journal is real, but it is a rehearsal store, not a funded
> production service. The `usefulServices` gate remains open. Current launch state: [`README.md`](README.md), [`LAUNCH_PLAN.md`](LAUNCH_PLAN.md), [`RESECURE_REPORT.md`](RESECURE_REPORT.md) and [`gate-status.json`](gate-status.json).

# Assigned useful-work foundation

The local `AssignedWorkJournal` in `packages/jgc-node/src/broker/assigned-work.ts`
supports one bounded program: the exact dot product of two signed int32 vectors
of equal length, from 1 to 4,096 terms. BigInt arithmetic produces a canonical
decimal result without floating point rounding. Resource units count terms;
they are not a claim of measured TFLOPS, energy or elapsed execution time.

Jobs bind a network, epoch, unique job ID, program digest and input commitment.
Leases bind a fresh ID, miner and deadline. Results commit to all those fields,
the assigned units and the output. The verifier re-executes the calculation.
An incorrect output, wrong context, wrong miner, expired or superseded lease,
or second completion is rejected before any result is recorded.

## Persistence and operation

Use a dedicated directory per network. Each accepted event is written with
exclusive creation and fsynced before returning. Every operation replays and
validates the checksum-linked journal. Competing writers cannot overwrite the
same revision; a writer encountering a conflict must retry from current state.
Returned objects are copies. There is a hard limit of 10,000 events; this is a
bounded rehearsal store, not a production database.

A partial write, missing entry, unexpected file, corrupt checksum or wrong
network causes a hard failure. Do not discard a broken entry and resume issuing
claims automatically. Preserve it and recover from a verified backup. This
does not authenticate storage against a malicious operator, detect a rolled-back
or truncated tail, or guarantee directory-entry durability on every filesystem.
Those properties need a transactional production store and external checkpoints.

## Integration boundary

The legacy `ComputeBroker.completeAssignment` now always returns false. Its
unbound `ComputeProof` objects cannot authorize assignment payments. The new
journal is intentionally separate from the running pilot and has no payout API.
The [HTTPS handoff](#one-worker-over-https) takes the worker identity from
the operator's pinned assignment. A request cannot choose the payee.
Inputs are stored in plaintext, so use synthetic or public vectors only.

## Signed worker results

Operator-authorized dispatch can now use `leaseToKey` with a pinned ML-DSA-65
public key. Its `workkey:` identity uses the full SHA3-256 key digest and is
not a wallet payment address. The worker signs `workResultSignatureHash(job,
output)` and submits through `completeSigned`. The domain-separated digest
binds the entire result context, including the network and fresh lease ID.
Key-assigned jobs reject the unsigned completion API. Signature evidence is
stored in the journal and reverified during replay, as well as the computation.

Legacy name-assigned jobs remain a trusted local rehearsal API. Do not expose
`lease`, `leaseToKey`, or unsigned `complete` directly to untrusted clients.
The operator controls enrollment and storage. Signed results alone cannot
prevent a malicious storage operator from replacing history.

## Funded reservation rehearsal

The journal now supports synthetic buyer credits and atomic reservation/settlement
for this bounded program. `credit(creditId, buyer, units)` is a trusted local
operator fixture API, **not a deposit endpoint**. Credit IDs cannot be reused.
Amounts are canonical positive decimal integers of at most 30 digits; accounting
uses BigInt. These balances are valueless rehearsal units, not JGC or wallet funds.

`createFunded` creates a job and subtracts its reservation from available buyer
credits in one event. Insufficient funds and duplicate job IDs fail without an
entry. The caller must already be authorized to act for the buyer. Funded jobs
require a `workkey:` lease, a valid signed result and a lease deadline no later
than reservation expiry. The signed result additionally commits to buyer, amount
and expiry; existing unfunded result commitments retain their original encoding.

Verified completion records the output, marks the reservation paid and credits
the assigned worker identity in **one** fsynced event. There is no separate payout
queue or external side effect. Replaying the journal reconstructs all three
changes together. Duplicate completion is rejected, including after a response
is lost and the caller retries following restart; callers can query the saved
job to reconcile that outcome. This guarantees at-most-once credit effects in a
valid journal, not exactly-once delivery of a response.

`refund` requires the matching buyer and either no lease or an expired lease.
An active lease cannot be cancelled out from under a worker. At the lease
deadline completion is rejected and refund becomes eligible. Refunded jobs are
terminal: they cannot be leased, completed, recreated or refunded twice. Expiry
does not automatically append a refund; an authorized caller must request it.
The existing trusted clock and storage assumptions still apply.

`funded-work.test.ts` checks conservation, replay/restart, duplicate credits and
jobs, competing instances, signed funding-term substitution, invalid results,
deadline boundaries, refunds and torn settlement records. A torn record blocks
all further access until operator recovery; it is not silently repaired. The
30-digit per-event bound and 10,000-event journal cap bound accounting size.

Local validation on 2026-09-13: `npm run release:check` passed 54 suites / 466
tests, typecheck, build, bundle verification and four release-manifest tests.
All ten remaining mainnet gates, including `usefulServices`, remain blocked.

## Buyer-signed authorization and consensus-anchored settlement

`AssignedWorkJournal` now supports ML-DSA-65 buyer-authorized job creation and
cancellation via `workBuyerIdentity(publicKey)` (`buyerkey:<sha3-256>`),
`workJobAuthorizationHash(...)`, `workCancelSignatureHash(...)`,
`createAuthorizedFunded(...)`, and `cancelAuthorized(...)`. Buyer signatures
are persisted and re-verified on every journal replay.

`packages/jgc-node/src/broker/funded-settlement.ts` adds
`FundedSettlementLedger`, pairing the assigned-work journal with a durable,
checksum-linked settlement log that anchors completed jobs to on-chain JGC
transactions (`buildJobSettlementAnchorScript` `OP_RETURN` commitment + worker
payout verification) and reconciles across:

- block confirmation on the active chain (`confirmed`),
- buyer-authorized cancellation/refund (`cancelled_refunded`, blocked while a worker lease is active),
- node and journal restarts (`reconcile(node)`),
- chain reorganizations where the settlement tx returns to the mempool and re-confirms once on the winning branch (`pending_reconfirm` -> `confirmed`), and
- chain reorganizations where the winning branch double-spends the buyer's funding UTXO (`orphaned_invalid`).

### Recover an interrupted test settlement

Keep the original signed transaction and cancellation request private.
Before handing a new payment to the node, the ledger checks admission
without changing the pending pool. It then flushes a `prepared` entry
with the transaction ID, digest of the signed inputs, result and payout
terms. A prepared entry alone proves no payment.

After a restart, call `reconcile(node)`. It sends nothing. A matching
pending transaction can establish `submitted`. Only an active block
can establish `confirmed`. If the transaction is absent, an operator
can explicitly retry `submitSettlement` with the original signed payment
and terms. Keep the complete input text, including the public key.
Older entries without an input digest allow observation only.

If a refund reached the work journal first, repeat `cancelAuthorizedJob`
with the original signed request. The ledger checks that refund before
recording cancellation. It credits the buyer once. A damaged journal or
missing original needs operator review. These checks cover local rehearsal
state and cannot protect against rollback of both journals.

## One worker over HTTPS

[`work-dispatch.ts`](../../packages/jgc-node/src/broker/work-dispatch.ts)
lets a designated worker collect one buyer-authorized testnet assignment and
return a signed answer. To reproduce the exchange locally, run this from
`packages/jgc-node` with the locked dependencies and OpenSSL installed.

```text
npm test -- --ci --runTestsByPath src/tests/work-dispatch.test.ts src/tests/funded-work.test.ts src/tests/assigned-work.test.ts src/tests/reorg.test.ts
```

The test creates short-lived certificates, binds only to loopback and uses
public example vectors and valueless journal credits. It checks that the
answer survives a restart and that two concurrent submissions credit the
worker once. No public listener, external deposit or block producer starts.

The operator creates the signed reservation and calls `leaseToKey` locally.
Use `dispatchAssignment(job, workerPublicKey)` to pin the network, job,
worker, inputs, lease window and funding terms on both sides. Each side keeps
its own TLS key private and receives the other side's self-signed certificate
through a trusted channel. [Node's mutual TLS checks](https://nodejs.org/api/tls.html#tlscreateserveroptions-secureconnectionlistener)
and an exact certificate match run before a job is shared. The client also
checks the server hostname. Keep work signing keys separate from TLS keys.

`createWorkDispatchServer` returns an unbound server. The caller controls
the interface, lifetime and shutdown. `runAssignedWork` fetches the assignment,
computes the integer dot product and submits only the output and signature.
The server accepts only `GET` and `POST` at `/v1/assignment`, with at most
eight requests per ten seconds and an 8 KiB result limit. A completed lease
returns its identifier, terms digest and result commitment. A retry reports `submitted: false`
without another credit. A new lease invalidates the previous endpoint.

Use public inputs only. The assigned worker can read the vectors and funding
terms. The operator can see connection metadata, and the journal holds inputs
in plaintext. Keep certificates, keys, journal files and individual results
out of public reports.

## Recover an encrypted result

Each hosted guide worker seals its own public result before upload. It
checks two files on its host, removes one, repairs it, then removes the
other. The second repair must use the recovered file. Only the recovered
public batch goes to the Windows reviewer. The job prints its SHA-256.

[`sealResult`](../../packages/jgc-node/src/broker/replicated-storage.ts)
accepts up to 128 KiB. The client retains the fresh AES-256-GCM key.
The authenticated terms bind two distinct storage keys and an expiry.
Each read requests the full encrypted object with a fresh random challenge.
The client checks the object digest, the holder's signature and the
authentication tag. A signed absence allows one repair from the remaining
copy. A fresh read must confirm it. Silence, corruption and an expired
contract fail the check. Each operation has at most ten seconds.

From `packages/jgc-node`, run `npm run build`, then
`npm test -- --runTestsByPath src/tests/replicated-storage.test.ts` and
`node --test scripts/guide-pilot/replay.test.mjs`. The latter restores
the archived guide record and rechecks its published digest and scores.

This exercise uses disposable keys and temporary files on one host per job.
It tests availability at the time of each read. Separate storage operators,
long-term custody, remote admission controls, funded storage, reviewed work
proofs and signed evidence remain outstanding for
[`usefulServices`](gate-status.json).
