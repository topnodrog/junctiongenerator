# Run a JGTC Testnet Node

For the opt-in hardware trial with a 24-word reward wallet, follow the
[system card and participant soak](SYSTEM-CARD-SOAK.md). The ordinary
participant flow below uses a separate, file-backed identity.

Start as an observer to check a seed, sync blocks and restart without a
wallet. Choose participation only if you agree to put a testnet address and
signed pilot receipts on the public ledger. Both modes bind peer and status
ports to loopback by default.

## Before you start

JGTC is early, valueless testnet software. It is not mainnet. A participant node
can earn valueless JGTC according to signed pilot receipts, but those
coins have no cash value and do not promise a future payment. The network may
be reset while the protocol is under development.

For a first run on one machine, use the local rehearsal below. To join an
operator's testnet, ask for at least two independent `wss://` seed URLs.
The runner has no built-in peers. The Google Cloud and Fly.io pilot is retired.

Keep the seed URLs private. Without an advertised address, the launcher dials
only configured seeds. It does not exchange peer lists. Use `--seed-only` to
force that behavior. A seed operator still sees incoming network connections.
Local rehearsals can use `ws://` on loopback, private IPv4 or a container name.

### Supported setup

- Windows, macOS, or Linux on an x64 computer
- Node.js 20.19–20.x, Node.js 22.x, or Node.js 24.x
- Git
- about 2 GB of free memory and 2 GB of free disk space for a starter node

Native ARM64 execution has not yet been verified in CI. Docker Desktop is an
alternative if you do not want to install Node.js and Git locally.

## Install the node

Open Terminal, PowerShell, or Command Prompt and run:

```text
git clone https://github.com/topnodrog/junctiongenerator.git
cd junctiongenerator/packages/jgc-node
npm ci
```

### Rehearse on one computer

From `packages/jgc-node`, run:

```text
npm run solo-soak -- --blocks 20 --nodes 3 --output .tmp/solo-soak/first-run.json
```

Three nodes connect over loopback. One disconnects while the other two
advance, then reconnects and catches up. The command exits after the run.
Open `.tmp/solo-soak/first-run.json` and check that `partition.exercised`,
`partition.reconnectSynced`, and `allNodesAgree` are all `true`. This tests
peer recovery using simulated receipts. See the [solo soak guide](SOLO-SOAK.md)
for longer runs.

### Observe an operator's testnet

Use a trusted operator’s WSS endpoint and checkpoint height and block hash.
Put the addresses in the comma-separated `JGC_SEEDS` environment variable
on the test machine. Avoid printing them or including them in screenshots.
Start with an empty, separate data directory.

```text
npm run testnet:public -- --seed-only --datadir ./data/observer
```

Check `http://127.0.0.1:7777/status` locally. Look for network
`jgtc-testnet-v2`, role `back-checker` and `participating: false`.
Check the recent block at the agreed height in `http://127.0.0.1:7777/explorer`
and compare its full hash. Ask for a recent checkpoint if the old one has
left the 12-block window. Press `Ctrl+C` to stop.
Clear `JGC_SEEDS`, restart with the same data directory offline and check
the saved tip. Stop again, restore `JGC_SEEDS` and confirm reconnection.
Keep the data and logs private. A peer count or a WSS handshake alone cannot
establish sync, new work or independent operators.

For a handshake-only diagnostic, run `npm run public-seed-probe -- --seed WSS_ADDRESS`
after building. Use an approved endpoint without credentials or personal
identifiers. The result is aggregate only. The command itself contains the URL.

### Participate by choice

With the same approved `JGC_SEEDS`, run `npm run testnet:participate`.
The node creates `data/testnet/participant-identity.json`. Keep this file
private and back it up securely. Never reuse it on a valuable network.
The participant address and signed pilot receipts are visible on the ledger.
A simulation receipt records participation in a block slot. It cannot prove
useful AI computation. See the [replayable guide search](../../../docs/PUBLIC_WORK.md)
for an example of independently checkable work on public documents.

There is no premine or spendable genesis allocation. In era zero, 50 valueless
JGTC accrue per block. Settlement distributes 7,200 JGTC per 144-block epoch.

Build from reviewed source with operator-supplied seeds. The historical
`jgc-node-v0.1.0` prerelease embeds retired endpoints. Leave it archived.
On Windows, use `npm.cmd` if PowerShell restricts `npm.ps1`.

### Start automatically on Windows

Only install a persistent participant if you have a trusted operator’s WSS
address. Replace the placeholder below with that verified address. The
installer has no default peers. A temporary observer needs no startup task.

```text
npm run windows:install -- -Seeds wss://your-operator.example
```

This builds the node with the active supported Node.js executable, registers a
per-user Windows scheduled task that starts the participant node after sign-in,
starts the node now, and creates a branded `JGC Node On-Off` shortcut on the
desktop. The task runs with normal user permissions and keeps the status and
peer ports bound to loopback unless you explicitly change the node configuration.

Keep private status, URLs and raw recorder output on the machine. The retired
cloud recorder is not part of the current deployment.

Use the desktop shortcut to switch the node off or on. Off disables the task so
it remains off after a restart; on re-enables automatic startup and launches the
node immediately. Windows displays a short confirmation for each action.

To remove the scheduled task and shortcut without deleting chain data or a
participant identity, run:

```text
npm run windows:uninstall
```

## Check that it is working

While the node is running, open
[http://127.0.0.1:7777/status](http://127.0.0.1:7777/status) in a browser.
Look for:

- `"running": true`
- `"network": "jgtc-testnet-v2"`
- `"peerCount": 1` or higher
- `"role": "participant"` and `"participating": true` only if you opted in
- `"producer": { "enabled": false, ... }`

An ordinary observer can instead run `npm run testnet:public` with the same
`JGC_SEEDS`; it reports `"role": "back-checker"` and `"participating": false`.
The status endpoint is loopback-only by default, so neither mode exposes
private key material. On a non-loopback bind, `/status` is hidden — use
`/explorer` instead. The public response includes recent heights, hashes,
receipt counts and issuance totals. A contribution key count cannot establish
the number of people or machines. Keep private status, enrollment files and
logs local. Peers can see connection metadata and public ledger addresses.

To save a filtered snapshot, run `npm run collect-soak-evidence` after building.
This checks the local explorer by default. For a coordinated remote check use
`-- --url https://your-seed.example/explorer`. The collector omits endpoints and
participant lists. It compares reported totals, settlements and epoch progress
with the local reward schedule. Treat a successful check as one observation.

## Docker alternative

Install Docker Desktop, clone or download this repository, open a terminal in
`packages/jgc-node`, and set your own bootstrap peers (no vendor hostnames are
baked in):

```text
JGC_SEEDS=wss://seed-a.example.net,wss://seed-b.example.org \
  docker compose -f compose.runner.yml up --build -d
```

Check the node at
[http://127.0.0.1:7777/explorer](http://127.0.0.1:7777/explorer). The private
`/status` route is deliberately unavailable in the container, which binds its
status listener to `0.0.0.0` for Docker port publishing; `/explorer` and
`/healthz` are the narrow read-only public routes. If you run the node directly
on loopback, `http://127.0.0.1:7777/status` remains available. Useful Docker
commands are:

```text
docker compose -f compose.runner.yml logs -f
docker compose -f compose.runner.yml stop
docker compose -f compose.runner.yml start
docker compose -f compose.runner.yml down
```

`down` removes the container but keeps the `runner-data` volume. Do not add
`-v` unless you deliberately want to erase the node's testnet data.

To participate through Docker, set `JGC_PARTICIPATE=true` before `up`. The
identity is stored in the persistent `runner-data` volume:

```text
# PowerShell
$env:JGC_PARTICIPATE="true"
docker compose -f compose.runner.yml up --build -d
```

## Update the node

Stop the node, then run these commands from `packages/jgc-node`:

```text
git pull --ff-only
npm ci
npm run testnet:participate
```

For Docker, stop it, pull the update, and repeat the `docker compose ... up
--build -d` command. Read the release notes before an upgrade because an early
testnet release may require a fresh data directory.

## Run privately or use another seed

For a standalone node that contacts no bootstrap peers:

```text
npm run testnet
```

To use a different bootstrap peer:

```text
npm run testnet -- --seed wss://seed.example.org
```

Repeat `--seed` to add more peers. Command-line values override the container
environment variables documented in the package README.

## Make a node publicly reachable

Operating a public seed opts into discovery. Put TLS/WSS on TCP 443 in
front of the node, publish a dedicated `--advertise wss://seed.example.test`
origin with no identifying path or query, keep the status endpoint private, use
persistent storage and backups, and monitor peer health and disk integrity.
Do not expose raw TCP 19444 or status port 7777 directly to the internet.

See [`../deploy/selfhosted/README.md`](../deploy/selfhosted/README.md) for the
current provider-neutral seed design (three independent failure domains) and
[`STORAGE-RECOVERY.md`](STORAGE-RECOVERY.md) before backup, restore, reset, or
recovery work. [`../deploy/README.md`](../deploy/README.md) is the archived
Google/Fly pilot record.

## Get help

Share the reviewed commit, tool versions, aggregate height and block hash
where requested, and the outcome. Remove names, device identifiers, addresses,
timestamps tied to participants, paths, keys, seed URLs and raw logs. Never
share wallet or identity files, recovery words, tokens or environment files.

Open an issue at
[github.com/topnodrog/junctiongenerator/issues](https://github.com/topnodrog/junctiongenerator/issues).
