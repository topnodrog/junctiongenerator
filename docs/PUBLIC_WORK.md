# Public guide search

The [workflow](../.github/workflows/guide-work.yml) builds a reading list from two disjoint collections in a single Git commit. Linux searches `docs/mainnet`. Windows searches `packages/jgc-node/docs`. Each scores six fixed topics using the node's exact integer dot product. Terms count per 10,000 words, with a 100-point title bonus and weights 3, 3, 2, 2, 1 in query order. The highest score wins, breaking ties in corpus and filename order.

Each job generates a disposable signing key in memory. Its signed test receipt commits to the run, attempt, source commit, topic list, input hashes and scores. A fresh Linux job recomputes every score from Git, verifies both signatures and admits the receipts into a single isolated JGTC block. A fresh Windows job recreates the block, persists it and checks the tip after restart. No peer listener, participant wallet, private document, visitor query or machine fingerprint is needed.

## Check a result

1. Open the linked [Actions run](https://github.com/topnodrog/junctiongenerator/actions/workflows/guide-work.yml). Check the exact commit, attempt, two scoring jobs on different operating systems, replay and Windows restart. The last job name contains the SHA-256 of the canonical, key-sorted JSON report.
2. From a clean checkout at that commit, run `npm ci --ignore-scripts` and `npm run build` in `packages/jgc-node`. Download the three artifacts for that attempt while available. Put only `Linux.json`, `Windows.json` and `guide-results.json` in `.tmp/guide-work/`.
3. Set `GITHUB_SHA`, `GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT` and `RESULT_DIGEST` from the run. Run `node scripts/guide-work.mjs verify`. Replaying with missing, changed or mixed inputs must fail. Run `node --test scripts/guide-work.test.mjs` for the local rejection tests.

Public reports contain guide paths, batch counts, hashes and run references. Temporary Actions artifacts also contain public scores, disposable public keys, signatures and simulation receipts. Never use this workflow for private material. GitHub's job history provides the machine evidence. Signatures alone cannot count machines. These are hosted virtual machines under one project, with no claim of independent volunteers, physical hosts, demand, paid work or live public-chain activity. Correctness comes from recomputation. The test receipt's weight is a simulation parameter. No launch gate accepts this run as closure.
