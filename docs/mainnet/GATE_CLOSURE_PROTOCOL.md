# Gate closure protocol

**Purpose:** turn "mainnet is blocked" into a finite, verifiable checklist that outside people can actually complete. Nothing in this document changes `packages/jgc-node/src/config/mainnet-readiness.ts`. A gate becomes `true` only after its signed evidence is accepted **and** the readiness record is updated in a reviewed release.

**Implementation:** `src/config/mainnet-launch-control.ts`, `src/crypto/proof-registry.ts`, `scripts/gate-status.mjs`, `scripts/mainnet-launch.mjs`, `scripts/proof-registry-check.mjs`, `scripts/sign-envelope.mjs`, `scripts/infra-guard.mjs`.

## 1. Why a protocol is needed

Before this pass the ten remaining gates were prose in `FINDINGS_AND_TODO.md`. Anyone could edit a boolean and claim readiness. Now there are four independent, machine-checked layers:

1. **Contract** — `GATE_EVIDENCE_REQUIREMENTS`: for each of the 12 gates, an owner, deliverable, exact artifact kinds, exact verification commands and whether an independent review is required.
2. **Evidence ledger** — one signed envelope per gate, bound to one 40-character release commit, with SHA-256 digests of every artifact and the CI run that produced it.
3. **Launch record** — an expiring, M-of-N signed record bound to the ledger digest, reviewed proof registry digest, release artifact digest, compiled chain identity/genesis and the readiness record.
4. **Policy** — a checked-in list of trusted Ed25519 public keys, a signature threshold (`>= 2`) and at least one independent reviewer signature. Empty by default: fail closed.

`npm run mainnet:launch` verifies all four, then calls `assertMainnetLaunchAllowed()`. It never starts a node.

## 2. Current machine-readable status

```text
cd packages/jgc-node
npm ci
npm run gates:status                  # all 12 gates, owners, deliverables, missing evidence
npm run proof:registry                # placeholder registry report
npm run mainnet:launch                # exits non-zero with the exact reasons
npm run infra:guard                   # no Fly.io / Google Cloud in the active kit
```

`deploy/selfhosted/launch-policy.json` has `trustedKeys: []`; `gate-evidence.json` has `records: []`; `proof-registry.json` is a placeholder; `mainnet-launch-record.json` does not exist. These are intentional.

## 3. Onboard a reviewer key (once per reviewer)

On an offline/operator-controlled machine:

```text
openssl genpkey -algorithm Ed25519 -out reviewer.key.pem
chmod 600 reviewer.key.pem
openssl pkey -in reviewer.key.pem -pubout -out reviewer.pub.pem
```

Compute the fingerprint exactly as the verifier does (after `npm run build`):

```text
cd packages/jgc-node
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {keyFingerprint} from './dist/config/mainnet-launch-control.js'; console.log(keyFingerprint(readFileSync('../../reviewer.pub.pem','utf8')));"
```

Add a PR containing **only** the public key and metadata (never the private key):

```json
{
  "keyId": "external-reviewer-01",
  "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
  "fingerprint": "<sha256 of SPKI DER>",
  "role": "independent-reviewer",
  "organization": "Independent / verified out of band"
}
```

The [launch plan](LAUNCH_PLAN.md) requires at least three distinct Ed25519 keys across at least two named organizations. Include a release signer and an independent reviewer. A key ID must match `^[a-z0-9][a-z0-9._-]{2,63}$`. Keep the threshold within the number of trusted keys. The verifier checks key type, unique fingerprints and organization labels. Verify real identities, authority and independence out of band. Reviewers must be independent of the owner, authors and other signing organizations. A reviewer may not share an organization with any trusted release signer, even one who sits out a particular vote.

## 4. Close one gate

### 4.1 Get the exact contract

```text
npm run build
node scripts/gate-status.mjs | jq '.gates[] | select(.gate=="proofSystem")'
```

For `proofSystem` the required artifact kinds are `proof-registry`, `ceremony-transcript`, `verifier-binary`, `external-crypto-review` and the verification commands are `npm test -- --runTestsByPath src/tests/proof-registry.test.ts` and `npm run proof:registry -- --check`.

### 4.2 Produce the artifacts

For governance, follow the [signed recovery drill](GOVERNANCE.md#release-recovery-evidence).
The verifier rebuilds authority from the enrolled policy and replays the
decisions across the saved checkpoint before accepting the artifact.

Every artifact is a real file with a SHA-256 digest. Example payload (save as `proof-system-payload.json`):

```json
{
  "schemaVersion": 1,
  "kind": "jgc-gate-evidence",
  "gate": "proofSystem",
  "status": "satisfied",
  "releaseCommit": "<40-character lowercase commit hash>",
  "summary": "Ceremony-produced BN254 registry with two external crypto reviews and strict verifier tests",
  "artifacts": [
    { "kind": "proof-registry", "path": "artifacts/proof-registry.json", "sha256": "<64 hex>" },
    { "kind": "ceremony-transcript", "path": "artifacts/ceremony-transcript.txt", "sha256": "<64 hex>" },
    { "kind": "verifier-binary", "path": "artifacts/jgc_verifier.wasm", "sha256": "<64 hex>" },
    { "kind": "external-crypto-review", "path": "reviews/crypto-2027-01.pdf", "sha256": "<64 hex>" }
  ],
  "verificationCommands": [
    "npm test -- --runTestsByPath src/tests/proof-registry.test.ts",
    "npm run proof:registry -- --check"
  ],
  "ciRun": "https://github.com/topnodrog/junctiongenerator/actions/runs/<id>/attempts/<attempt>",
  "externalReview": {
    "reportSha256": "<64 hex>",
    "reviewerKeyIds": ["external-reviewer-01", "external-reviewer-02"],
    "findings": "none-high-or-critical"
  }
}
```

Rules enforced by `evaluateGateLedger()`:

- `artifacts[].kind` set must equal the requirement's set exactly (no extra/missing kinds).
- `verificationCommands` must equal the requirement's list exactly.
- Stage an immutable archive beside the ledger or supply `--evidence-root <directory>`. Use relative paths with forward slashes. Empty files, links, traversal, repeated kinds, reused bytes within a gate and SHA-256 mismatches fail. Hash the exact stored bytes, including line endings. Each structured JSON artifact has a 2 MiB limit.
- Supply a nonzero 40-character release commit shared by the ledger, signed records and launch record. A malformed ledger cannot show any accepted gate.
- Use one complete successful public push or manual dispatch at the signed commit. [Pull-request checkouts can test a merge commit](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request). Partial reruns, skipped required steps, missing job history and mixed commits or attempts fail verification.
- Use `jgc-node-ci.yml` for gates that name test suites. All five jobs must run every tracked suite and the consensus vectors. The matrix covers Node 20 on Windows and macOS and Node 20, 22 and 24 on Linux. The same attempt must pass strict Rust/WASM proof admission. Rebuilds need `jgc-node-release.yml`. The soak and independent review can use either workflow alongside their required signed files.
- After local signatures and files pass, the verifier asks the public GitHub API for the run, attempt, jobs and applicable release tree. It sends only public identifiers. It sends no local files, keys, private logs or credentials. Missing or unavailable history blocks acceptance.
- `scripts/check-ci-suites.mjs` compares the local Jest report with Git's tracked `src/tests/*.test.ts` files. Each suite must run at least one test and every test must pass. The consensus vector step name carries the SHA-256 of the compact UTF-8 JSON array of sorted package-relative suite paths with forward slashes. The verifier compares that digest across operating systems and against the signed release tree. Keep raw reports private because they contain machine paths.
- `missingTests` names any required suites missing or empty in the checkout. For signed records the verifier also checks that each named suite exists as a nonempty regular file in the release commit's Git tree. A missing or truncated tree blocks acceptance. Reviewers still inspect the assertions and CI steps and rerun the commands. A suite digest covers which files ran. It cannot judge the quality of a test.
- Every gate requires at least two distinct trusted signatures. An external review digest must match the actual report file. The proof registry, ceremony transcript, report and both or all named cryptographic reviewers must agree with the release manifest.
- Each reviewer listed in a gate's `externalReview.reviewerKeyIds` must be a distinct trusted independent reviewer and sign that gate record. The launch policy's `minIndependentReviewers` sets the separate quorum for the final launch record.
- The whole payload is signed over canonical sorted JSON; a single changed byte invalidates it.

### 4.3 Sign and add to the ledger

```text
cd packages/jgc-node
npm run sign:envelope -- \
  --payload ../../proof-system-payload.json \
  --key ../../reviewer.key.pem \
  --key-id external-reviewer-01 \
  --out ../../proof-system-envelope.json
```

Put the resulting `{ "payload": ..., "signatures": [...] }` object into `deploy/selfhosted/gate-evidence.json`'s `records` array. Repeat for all 12 gates. Re-run `npm run gates:status`; `evidenceSatisfied` must be `true` for every gate.

The next signer adds a signature with `--append true` over the identical canonical payload. Each signer keeps their own key offline. An unsigned declaration, self-review or a successful workflow alone is insufficient.

### 4.4 Check the soak

For `soloSoak`, include a redacted immutable log, inventory, restore and failure drill evidence, an independent report and a structured `soak-evidence` summary. Bind the summary to `kind: "jgc-release-soak/v1"`, the release commit, compiled genesis hash and strict proof mode. Record `headerClock: "wall"`, `acceleratedHosts`, `acceleratedBlocks` and the real-cadence monotonic `elapsedMs`. Acceleration needs at least two hosts and 100,000 blocks.

The `checkpoints` array records increasing settlement boundaries over at least 72 measured hours and three cycles. Each entry contains an observed UTC `at`, `height`, agreed tip `hash`, number of agreeing `hosts` (at least two) and `supplyConserved`. Operators independently check host separation, log continuity, restart, restore, seed loss and reorg recovery before signing. Keep machine identities private. Neither a local simulation nor a synthetic header clock qualifies.

Keep the operator contact list, endpoints and full logs offline. The signed gate record needs four redacted files plus the independent report. Use the field names below and UTC timestamps in `YYYY-MM-DDTHH:mm:ss.sssZ` form. Extra fields in the structured records fail verification.

1. Save the existing `soak-evidence` summary above. At each settlement use the latest observation time among the reporting hosts. Set `elapsedMs` to the shortest measured interval across those hosts. The same group of at least two hosts must share 72 hours from the last host to start through the first host to finish. All hosts must observe each settlement before any observes the next one.
2. Give each host a fresh offline Ed25519 key for this exercise only. Save `inventory` as a JSON array of its public SPKI PEM strings, one per host. Use independent random keys without machine names, wallet addresses or identifying labels. Reviewers privately check that each corresponds to a different machine.
3. Save `restore-drill-evidence` as a JSON object with the six fields below. Each tip contains exactly `height`, `hash` and `peers`. Match the height and hash to a settlement in the signed summary. Record the actual peer count, with zero for offline readings. Keep names, addresses and logs out of this file.

   | Field | What to record |
   | --- | --- |
   | `kind` | `jgc-soak-drills/v1` |
   | `summarySha256` | SHA-256 of the exact `soak-evidence` file |
   | `restart` | Offline tip after reopening the original store |
   | `restore` | Offline tip after restoring a backup into a clean directory |
   | `seedLoss` | An object with the offline `isolated` tip and a later `reconnected` tip with at least one peer |
   | `reorg` | An object with the conflicting block's `height`, the `displaced` hash, the different `winner` hash, the `replayed` hash at that same height after restart and the offline `tip` at or above it |

   The replayed block must match the winner. If the conflict is at a settlement, the winner must match the agreed hash there. Reviewers inspect the original logs privately to confirm the events, including the branch history between settlements. A successful restart never supplies missing observation time.

4. Each host signs its own payload below with `npm run sign:envelope` as in §4.3. Use the public key fingerprint from §3 as `--key-id`. Save the envelopes in inventory order in the JSON array `soak-log`. Each envelope contains one signature. Host keys have no launch authority.

| Host payload field | Required value |
| --- | --- |
| `kind` | `jgc-soak-host/v1` |
| `summarySha256`, `inventorySha256`, `drillsSha256` | SHA-256 of the exact files from steps 1 to 3 |
| `accelerated` | Agreed final `{height, hash}` from genesis, or `null` for a host that only observed the real-cadence run |
| `checkpoints` | One observation per settlement, or `[]` for an acceleration-only host |

Each observation records `at`, monotonic `elapsedMs` since the first observation (zero at the start), `height`, `hash`, `utxoAtoms` and `pendingAtoms`. Supply amounts are decimal strings in the smallest unit. At each settlement the node clears the pending pool. Every host must report `pendingAtoms` as `"0"` and `utxoAtoms` as the full issuance through that height. At least two different keys must attest to the same accelerated tip. The real-cadence observers must each measure 72 hours or more on both clocks. Keys prove separate signatures. Verifying the hardware, time sources and operational independence still requires outside review.

### 4.5 Check independent rebuilds

For `reproducibleArtifacts`, require a successful `jgc-node-release.yml` attempt for the signed commit. The verifier checks two Linux builds and one Windows build, a byte comparison and an extracted runner rehearsal. The rehearsal step name must include the SHA-256 of three lowercase digests in order, one per line with a final LF. They cover the ZIP, the manifest inside it and the CycloneDX inventory. The signed files must reproduce this digest. Collect four files.

1. The `release-archive` must have the same SHA-256 as the artifact presented for launch.
2. The `release-manifest` must be the V2 inventory for that commit, mainnet chain, genesis and strict proof mode. Recompute the sorted file tree hash. Keep peer addresses out of the package.
3. The `sbom` must be a nonempty CycloneDX inventory. The component properties `jgc:release:commit` and `jgc:release:manifest:sha256` bind it to the commit and exact manifest bytes.
4. The `independent-rebuild-attestation` is a JSON object with `kind` equal to `jgc-independent-rebuild/v1`, `releaseCommit` and a `builds` array. Each entry includes `reviewerKeyId`, `artifactSha256`, `manifestSha256` and `sbomSha256`. All three digests must match the supplied files. Use the attestation's digest as `externalReview.reportSha256`.

At least two independent reviewers from distinct organizations must each perform a clean rebuild, check the extracted contents and inventory, and sign the gate envelope. List precisely those key IDs in the attestation and external review. Keep machine and operator details private. Human reviewers establish actual independence, inspect the archive and confirm that the inventory is complete.

The [current runner workflow](../../.github/workflows/jgc-node-release.yml) stages a testnet package. In a clean checkout, run `npm ci` in `packages/jgc-node`, set `JGC_RELEASE_COMMIT` to the full hash of HEAD and run `npm run release:stage`. Staging reads the selected files from that Git commit and compiles them in a fresh directory. Leave `JGC_RELEASE_SEEDS` unset for the standard build. Any override appears in the manifest. Without a commit, staging uses local files for a `working-tree` rehearsal. The current V1 testnet manifest cannot satisfy the V2 mainnet requirement.

## 5. Proof registry gate (special case)

`deploy/selfhosted/proof-registry.json` must be a `ProofRegistryManifest`: full-length G1 (64-byte) and G2 (128-byte) hex points, `ic.length === numPublicInputs + 1`, unique circuit IDs, a ceremony with ≥2 participants and a transcript digest, and ≥2 external reviewer key IDs with `status: "no-unresolved-high-or-critical"`. It must match `MAINNET_NETWORK` (`jgc-mainnet-v3`, its consensus version and proof mode).

```text
npm run proof:registry -- --check     # exit 0 only when reviewed
```

The launch check inspects the `CIRCUIT_REGISTRY` used by the strict verifier. Every installed circuit and parameter must match the reviewed release manifest. The proof-registry report shows the supplied manifest and the installed keys separately. The current binary contains placeholder keys.

## 6. Sign the launch record

First collect the values:

```text
cd packages/jgc-node
npm run gates:status | jq '.ledgerSha256, .proofRegistry.registrySha256'
node --input-type=module -e "const n=await import('./dist/config/networks.js'); console.log(JSON.stringify({chainId:n.MAINNET_NETWORK.chainId,consensusVersion:n.MAINNET_NETWORK.consensusVersion,proofMode:n.MAINNET_NETWORK.proofMode,genesisHash:n.networkGenesisHash(n.MAINNET_NETWORK)},null,2));"
sha256sum <release-archive.zip>       # artifactSha256
```

`mainnet-launch-record-payload.json`:

```json
{
  "schemaVersion": 1,
  "kind": "jgc-mainnet-launch-record",
  "network": { "chainId": "...", "consensusVersion": 0, "proofMode": "...", "genesisHash": "..." },
  "releaseCommit": "<40 hex>",
  "artifactSha256": "<64 hex>",
  "proofRegistrySha256": "<64 hex>",
  "ledgerSha256": "<64 hex>",
  "readiness": {
    "schemaVersion": 1,
    "status": "ready",
    "network": { "chainId": "...", "consensusVersion": 0, "proofMode": "..." },
    "gates": { "...all 12 keys...": true }
  },
  "issuedAt": "2027-..-..T..:..:..Z",
  "expiresAt": "2027-..-..T..:..:..Z",
  "activation": { "valueBearing": true, "earliestActivationHeight": 1 }
}
```

Sign with at least `threshold` distinct keys and the configured number of independent reviewers. This example uses a policy requiring two signers and one independent reviewer.

```text
npm run sign:envelope -- --payload ../../mainnet-launch-record-payload.json \
  --key ../../release.key.pem --key-id release-signer-01 \
  --out ../../mainnet-launch-record.json
npm run sign:envelope -- --payload ../../mainnet-launch-record-payload.json \
  --key ../../reviewer.key.pem --key-id external-reviewer-01 \
  --out ../../mainnet-launch-record.json --append true
```

Copy the completed envelope to `deploy/selfhosted/mainnet-launch-record.json` only after the reviewed release is published. Then:

```text
npm run mainnet:launch -- --artifact <path-to-downloaded-release-archive>
```

The verifier reads the selected archive and compares its SHA-256 with the digest in the signed launch record. A missing, unreadable or different archive blocks approval. The report includes the observed digest so another operator can repeat the check.

Approval also requires a valid policy, both signature quorums, an unexpired record, the exact compiled identity and genesis, matching ledger and reviewed registry digests, signed evidence for all 12 gates and a passing readiness record in the release.

**Even then this tool does not start a network.** Value-bearing activation requires the published runbook and a mainnet node launcher, neither of which exists today.

## 7. CI enforcement and anti-bypass rules

- `.github/workflows/infra-guard.yml` checks the deployment kit, monitor, blocked registry and launch. `node scripts/gate-status.mjs --check-snapshot` compares the public report with the verifier and rejects newly enabled engineering flags without signed evidence. The two earlier engineering milestones receive no signed closure credit. Refresh from `packages/jgc-node` with `node scripts/gate-status.mjs > ../../docs/mainnet/gate-status.json` after building.
- `.github/workflows/jgc-node-ci.yml` still asserts the exact ten missing gates in `mainnet:preflight`.
- No gate may be closed by the person who implemented it alone.
- A consensus change invalidates all evidence for the affected gates: increment the consensus version, re-run the pinned vectors, create a new genesis if before activation, and re-sign.
- A key compromise removes the key from the policy and re-signs every affected record; old envelopes remain in Git history for audit.
- Publish only sanitized evidence and reports. Remove personal identifiers, private paths, addresses, raw participant logs, keys and credentials before hashing and signing. Provide the private originals only through an authorized review process.
- If independent reviewers never materialize, the terminal safe state is a **zero-value canary**, not a value-bearing mainnet (see `docs/mainnet/README.md` solo policy).
