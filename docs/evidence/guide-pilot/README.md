# Which guide should I read?

On December 27, 2026, three GitHub-hosted jobs ranked 29 public Junction
Generator guides for six topics. A [fourth job](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/job/161222392957)
recalculated all 174 scores, checked the three signatures and verified that
the same isolated test block survived an offline restart.

| I want to | Top match in the tested snapshot |
| --- | --- |
| Connect a node | [Run a node](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/packages/jgc-node/docs/RUN-A-NODE.md) |
| Recover a wallet | [Wallet recovery](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/packages/jgc-node/docs/WALLET-RECOVERY.md) |
| Understand assignments | [Assigned work](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/docs/mainnet/ASSIGNED_WORK.md) |
| Study payment privacy | [Shielded payments design](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/docs/mainnet/SHIELDED_PAYMENTS_V3_DESIGN.md) |
| Review the project | [Reviewer onboarding](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md) |
| Check launch requirements | [Gate closure protocol](https://github.com/topnodrog/junctiongenerator/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/docs/mainnet/GATE_CLOSURE_PROTOCOL.md) |

These are historical matches. Check current instructions before using a guide.
The calculation weights keyword counts and title matches. The test network
uses simulated compute weights. This exercise shows a repeatable search
calculation on project-controlled runners. It cannot establish volunteer
participation, separate operators, model inference or mainnet readiness.

## Check the work

In [attempt 2](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/attempts/2),
[Windows](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/job/161217289696)
and [macOS](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/job/161217289741)
each scored ten guides. [Linux](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/job/161217289717)
scored nine. The first attempt lacked a macOS result and was incomplete.
The [saved record](guide-replay.json) contains only public test data and
disposable job signatures. GitHub identifies the machines that ran the jobs.
The signatures bind the results to the run, attempt and tested revision.

The tested merge `ffbd6cd` has the same file tree as [0610750](https://github.com/topnodrog/junctiongenerator/commit/061075026490fe5f4ec0b1be4907820d7574cf50).
In a full checkout containing this record, run the following from
`packages/jgc-node` with Node.js 22. The index check reads the original
documents from Git. The replay uses only the local computer.

```text
npm ci --ignore-scripts
npm run build
node scripts/guide-pilot/index.mjs
node scripts/guide-pilot/replay.mjs ../../docs/evidence/guide-pilot/guide-replay.json 836ceb4a1f1d8c1b323963a3b251a543cc9cf09bda0bd1a4691d5305f3444eeb
```

Compare the final argument with the SHA-256 printed by the fourth job.
The replay must return three verified batches, no missing batches, 29
guides, 174 scores and the six matches above. It rejects an altered block,
changed scores and results from a different attempt.

## Recover after a split

After the build above, run `node scripts/guide-pilot/recovery.mjs`.
It replays the saved guide block, then uses simulated contributions on
loopback. It takes no addresses or keys. In CI the Windows reviewer runs
the same drill with the three batches from that attempt.

The first source disconnects at height 143. Two local nodes build different
blocks at 144. The shorter branch must find the common history, follow
the heavier valid branch and retain it when reopened offline. A backup
from 143 must catch up and then serve the final stretch. At heights 143,
287, 431 and 575 the check compares the tip, original guide block, cleared
reward pool and total issuance. The last check reopens all three stores.

The report prints public hashes, counts and measured elapsed time.
Only the guide scores represent useful work. Each rehearsal runs in one
process on one host. It cannot establish independent operators, real
network uptime or a signed release gate.
