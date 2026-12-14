# Public guide search

The [workflow](../.github/workflows/guide-work.yml) builds a reading list from two disjoint collections in a single Git commit. Linux searches `docs/mainnet`. Windows searches `packages/jgc-node/docs`. Each scores six fixed topics using the node's exact integer dot product. Terms count per 10,000 words, with a 100-point title bonus and weights 3, 3, 2, 2, 1 in query order. The highest score wins, breaking ties in corpus and filename order.

Each job generates a disposable signing key in memory. Its signed test receipt commits to the run, attempt, source commit, topic list, input hashes and scores. A fresh Linux job recomputes every score from Git, verifies both signatures and admits the receipts into a single isolated JGTC block. A fresh Windows job recreates the block, persists it and checks the tip after restart. No peer listener, participant wallet, private document, visitor query or machine fingerprint is needed.

## Reproduce the published search

[Run 49243071258, attempt 1](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/attempts/1) scored 29 public documents on 14 December 2026. [Linux](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/job/151494094344) handled 19 and [Windows](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/job/151494093856) handled 10. A [replay](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/job/151494367082) and [Windows restart](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/job/151494660484) passed. The [report and signed public batches](evidence/guide-work/) preserve all 174 scores after the workflow downloads expire.

From `packages/jgc-node`, run `npm ci --ignore-scripts`, `npm run build` and `node scripts/guide-archive.mjs`. The Git checkout must contain commit `5923dd84e44295e4963efc10d529537294382a9b`. In a shallow clone, fetch it by full hash from the project first. Add `--hosted` to also query GitHub for the exact successful jobs, source, attempt and report digest. Offline replay verifies computations and signatures only. Job history can expire.

## Rebuild the portable testnet runner

The [build record](evidence/runner-build.json) covers [commit 5923dd8](https://github.com/topnodrog/junctiongenerator/commit/5923dd84e44295e4963efc10d529537294382a9b). [Ubuntu 22.04](https://github.com/topnodrog/junctiongenerator/actions/runs/49243169055/job/151494425697) and [Ubuntu 24.04](https://github.com/topnodrog/junctiongenerator/actions/runs/49243169055/job/151494425185) produced the same ZIP and software bill of materials. A [third job](https://github.com/topnodrog/junctiongenerator/actions/runs/49243169055/job/151494820755) compared the bytes, verified the manifest and tested the extracted runner. Publishing was skipped. A clean Windows checkout produced byte-for-byte matches for both files. All 839 archived files matched the manifest. The inventory lists 416 components.

Use the exact revision in a clean checkout. From `packages/jgc-node` with Git, Node 22 or 24 and Python 3.11 or later, run the following. Compare the final tree digest and the SHA-256 of both output files with the record. The GitHub download wrapper has a different digest.

```text
npm ci --ignore-scripts
npm run release:check
npm run release:stage -- --from-head
npm run release:verify
python scripts/archive-runner-release.py .tmp/release/jgc-node-v0.1.0 .tmp/runner.zip
python scripts/release-sbom.py .tmp/release/jgc-node-v0.1.0 .tmp/runner.cdx.json
```

This is a portable testnet runner. It is separate from the volunteer Windows wallet. The project controls both hosted builds. No independent reviewer signed this comparison and no release gate accepts it alone.

The [13 December results](https://github.com/topnodrog/junctiongenerator/blob/5923dd84e44295e4963efc10d529537294382a9b/docs/PUBLIC_WORK.md) remain available with their original receipts and build record.

## Check a new run

1. Open the linked [Actions run](https://github.com/topnodrog/junctiongenerator/actions/workflows/guide-work.yml). Check the exact commit, attempt, two scoring jobs on different operating systems, replay and Windows restart. The last job name contains the SHA-256 of the canonical, key-sorted JSON report.
2. From a clean checkout at that commit, run `npm ci --ignore-scripts` and `npm run build` in `packages/jgc-node`. Download the three artifacts for that attempt while available. Put only `Linux.json`, `Windows.json` and `guide-results.json` in `.tmp/guide-work/`.
3. Set `GITHUB_SHA`, `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT` and `RESULT_DIGEST` from the run. Run `node scripts/guide-work.mjs verify`. Replaying with missing, changed or mixed inputs must fail. Run `node --test scripts/guide-work.test.mjs` for the local rejection tests.

Public reports contain guide paths, batch counts, hashes and run references. The supporting files include public scores, disposable public keys, signatures and simulation receipts. Never use this workflow for private material. GitHub's [hosted runner model](https://docs.github.com/en/actions/concepts/runners/github-hosted-runners) and job history provide the machine evidence. Signatures alone cannot count machines. These are hosted virtual machines under one project, with no claim of independent volunteers, physical hosts, demand, paid work or live public-chain activity. Correctness comes from recomputation. The test receipt's weight is a simulation parameter. No launch gate accepts this run as closure.
