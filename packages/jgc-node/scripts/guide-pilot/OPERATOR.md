# Operator checklist for one guide round

Use a reviewed source checkout on a trusted operator machine. These commands run from `packages/jgc-node` after `npm ci --ignore-scripts` and `npm run build`. The worker kit excludes the operator command.

## Confirm readiness

- Obtain permission for the specific test. Confirm the operator-controlled WSS address and testnet checkpoint privately. Keep normal network protections in place. Do not change a volunteer’s network or computer settings.
- Confirm that every worker has checked the exact kit digest, passed option 1 and agreed to the network disclosures in [Guide Check](README.md). Allow departures before assigning slots.
- With approval for one observation, run `node scripts/guide-pilot/operator.mjs --observe`. Supply the trusted height, hash and address at the hidden prompts. One outbound connection must complete its handshake, agree on the checkpoint, conserve supply and reopen the same tip offline. A seed can serve history without producing blocks.
- Confirm the current tip independently. Do not start a second producer. If production ownership is uncertain, stop here. A successful observation cannot settle that question.

## Run the approved test

If the network already has a producer, use that operator’s schedule. Otherwise, only a specifically authorized sole producer may run the following limited round. There is no protocol lock against a second producer.

1. In the worker kit use option 2 with the agreed current tip and two to five available workers. Reserve each invitation for one worker. Keep the organizer code local.
2. Run `node scripts/guide-pilot/operator.mjs --one-round`. Enter the organizer code, address and confirmation at the prompts. The operator dials out to the existing seed. No new public listener or configuration change is needed.
3. Call only the assignments announced as ready. Each group takes up to three worker connections plus the operator, respecting the normal four-per-host limit even if the tunnel presents one address. Wait for the first group to close its connections before calling the next one.
4. The operator checks the signed commitments against the assigned calculations, allows at most 35 minutes per group and respects the testnet interval. It submits at most one new block per complete group. Unrelated transactions, audits or receipts, a lost peer, or a competing block stop the run. After any interruption check the seed’s tip before considering a new attempt. Earlier blocks can already be on the network.
5. Keep the submitted block heights private for review. Collect the actual worker replies and use option 4 on a fresh observer. Require identical active block hashes, distinct signatures, conserved supply, offline replay, all 29 guides and 174 scores. Keep failed or partial runs separate. Never create an answer on behalf of a missing worker.

## Evidence boundary

Verify machine separation through the operator’s direct coordination. Count it as unconfirmed if the only evidence is keys or sessions. Use only aggregate results for any approved public report. Never publish invitations, reply lines, machine identifiers, personal details, locations, logs or network addresses.

The cross-platform CI check uses disposable hosted jobs. Their public test batches have no volunteer input. Its isolated block, the local rehearsal and a coordinated run are three different records. None establishes independent operation, a multi-day soak, paid compute or launch approval.
