# Guide Check

Score 29 public Junction Generator guides for six topics. Every worker gets a different part of the list. The reviewer checks the answers against the signed receipts in new testnet blocks and recomputes every score.

**Private pilot.** Use only a copy whose SHA-256 matches the organizer’s trusted record. Leave security software on. No payment, wallet, recovery words, account, administrator access or startup task is needed.

## Check a computer

Extract the whole Windows x64 folder, open **Guide Check.cmd**, then choose **1**. On a Mac with a supported, patched Node.js 22 or 24 already installed, open the JavaScript kit folder in Terminal and run `node scripts/guide-pilot/start.mjs local`. For the menu, omit the last word `local`. Respect operating system warnings. Keep an uncertain or unsupported Mac out of the network.

Expect two signatures, 29 guides and 174 scores. This creates a temporary producer and two workers on this computer only. It does not show that two computers were used. Closing the program stops the check. Input is hidden.

## Run a coordinated round

Only proceed with explicit permission for the test and release. The operator must first confirm a working secure seed, an active designated producer and a recent trusted block height and hash. The worker kit cannot start an external producer.

1. **Organize.** Choose **2** on one machine. Enter the number of confirmed workers, 2 to 5, and the checkpoint. Keep the new `G1.` organizer code private for review. Send a different `W1.` invitation privately to each worker. The organizer can take one invitation. Anyone who has a copy can use it. Never post these codes in a channel. Provide the trusted WSS address and checkpoint separately. Run a new round for a different group.
2. **Work.** Each worker chooses **3** and pastes only their own invitation. Compare the displayed block hash with the operator’s record. Enter the private WSS address. Type `YES` only when ready. Keep the computer awake. The program allows up to 35 minutes for sync and 20 more for inclusion. It sends one signed result commitment for the next block.
3. **Return the answer.** After the new block survives an offline restart, copy the single line beginning `A1.` to the organizer privately. Copy the entire line even if it wraps. It contains public scores and references to the receipt. Do not send logs or screenshots.
4. **Review.** On another fresh observer, choose **4**, enter the private organizer code and paste one answer per prompt. Press Enter early if someone is missing. Check the trusted hash and seed again. Review uses its own copy of the active chain. Accept the rankings only when every assignment passed. A missing block, changed answer or reused key invalidates the check.

Start only when called. Workers join in pairs so the operator and one observer can stay connected. For five workers, call 1 and 2, then 3 and 4, then 5. Wait for each group to disconnect and return its answers before calling the next.

Results may land in the first six blocks after the checkpoint. If a submitted receipt misses its target, a block is replaced or time runs out, keep the failed result. Confirm a fresh checkpoint with the operator before starting a new round. Never switch off protection to get a pass.

## What can be shared

Keep the seed, organizer code, invitations, individual answers, logs and machine details private. Each worker uses a fresh key held in memory. The network sees its test address, public key, receipt, weight and timing. The seed or its provider can see the connecting IP. Temporary chain storage is removed on normal exit. A forced shutdown can leave files in the temporary folder.

Share only the final counts and recommended public guides after review. Distinct signatures prove distinct keys. Separate computers, networks and independent operators need additional evidence. Scores use weighted term frequencies. The testnet uses simulated weights and disposable test addresses. Any test credits associated with these keys are inaccessible after the run. This does not prove model inference, paid work, continuous operation or mainnet readiness.

## Reproduce from source

In `packages/jgc-node`, use the locked dependencies and build the node. The checked-in table contains only public guide names, word counts, term counts and title matches from [the pinned revision](https://github.com/topnodrog/junctiongenerator/commit/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac). With that commit available locally, run `node scripts/guide-pilot/index.mjs` to reproduce the table. Each topic weights the five frequencies per 10,000 words by 3, 3, 2, 2 and 1, adding 100 before weighting each term in the title.

Run `node --test scripts/guide-pilot/pilot.test.mjs` and `node scripts/guide-pilot/pack.mjs`. To build the Windows ZIP, have Python 3.11+ on the build PC and pass the official `node-v24.22.3-win-x64.zip` path as the last argument. The packager verifies the runtime, stages a fresh kit under `.tmp`, runs the offline check and writes files in a fixed order with fixed timestamps. Participants need no Python installation. The kit stays local.
