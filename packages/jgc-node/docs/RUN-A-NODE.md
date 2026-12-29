# Run a JGTC Testnet Node

For the opt-in hardware trial with a 24-word reward wallet, follow the
[system card and participant soak](SYSTEM-CARD-SOAK.md). The ordinary
participant flow below uses a separate, file-backed identity.

This guide is for anyone who wants to run the JGTC network: JGC monetary and
settlement rules with valueless test coins. The
safest owner-operated default is an outbound-only participant: it contributes
signed pilot receipts, keeps its own chain data, and does not open an inbound
peer port on your computer. Each owner participant should also run its own
recorder, so a Windows update or one offline machine cannot be hidden by a
shared back-checker.

## Before you start

JGTC is early, valueless testnet software. It is not mainnet. A participant node
can earn valueless JGTC according to signed pilot receipts, but those
coins have no cash value and do not promise a future payment. The network may
be reset while the protocol is under development.

For a first run on one machine, use the local rehearsal below. To join an
operator's testnet, ask for at least two independent `wss://` seed URLs.
The runner has no built-in peers. The Google Cloud and Fly.io pilot is retired.

The runner dials exactly those seeds and retries them while preserving local
chain data. Plain `ws://` is accepted only for loopback, single-label hostnames
or private RFC1918 addresses. See
[`deploy/selfhosted/README.md`](../deploy/selfhosted/README.md) for the current
provider-neutral seed kit. The old two-seed runbook is
[archived](../../../docs/PUBLIC_SEED_DEPLOYMENT.md).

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

### Join an operator's testnet

Replace both example URLs with addresses from your operator. This command
works in PowerShell, Command Prompt, and POSIX shells:

```text
npm run testnet:participate -- --seed wss://seed-a.example.net --seed wss://seed-b.example.org
```

You can also supply the addresses in the comma-separated `JGC_SEEDS`
environment variable. The command builds the node and starts it. A successful
startup prints lines like these:

```text
[testnet] network: jgtc-testnet-v2 (simnet-receipts-v1)
[testnet] seeds:   wss://seed-a.example.net, wss://seed-b.example.org
[testnet] role:    participant
```

Node status is private: on the default loopback bind use
`http://127.0.0.1:7777/status`; on a container or public bind use the narrow
`http://127.0.0.1:7777/explorer` instead (see
[Network exposure](../README.md#network-exposure)).

Leave that terminal open. Press `Ctrl+C` to stop the node cleanly. Its chain
data remains in `data/testnet` and is reused on the next start.

### Use the pinned closed-beta release

The `jgc-node-v0.1.0` GitHub prerelease is a **historical closed-beta artifact**:
it embeds the now-retired Google/Fly seed hostnames and must not be used as the
current runner path. It is referenced here only so old evidence can be
reproduced. Download its ZIP and `SHA256SUMS.txt`, verify the archive as
described in the release notes, extract it, then run `npm ci`. For a current
node, build from this checkout and supply your operator's seed URLs.
The historical `RELEASE-MANIFEST.json` reports:

- `"version": "0.1.0"`;
- `"network": "jgtc-testnet-v2"`;
- genesis `da5c0c28e076211e13e75f8cd28fe98f81080dafefc5ad803620961d16ee1d77`;
- the full release commit used to build the archive.

### Record your participation

The standard owner setup already starts participant mode. To switch an existing
ordinary validator into participant mode, stop it and rerun the command under
[Join an operator's testnet](#join-an-operators-testnet) with your seed URLs.

The first run creates `data/testnet/participant-identity.json`, prints its
`1QGC...` address, and submits one equal-weight signed pilot receipt for each
new block slot. That address and its receipts are committed to the blockchain;
at the 144-block epoch boundary, the normal consensus settlement creates and
distributes valueless JGTC proportionally among recorded participants.

There is no JGTC premine and no genesis-funded faucet. Genesis has zero
spendable supply. Era 0 accumulates 50 JGTC for each ten-minute block, and the
settlement creates 7,200 JGTC after 144 blocks. Settlement outputs then follow
the same coinbase-maturity rule as JGC.

Back up the identity file privately. It establishes control of your testnet
participation address. Never publish it and never reuse it on a valuable
network. The receipt proves that this identity joined a block slot; the current
simulation receipt does **not** prove useful AI computation.

Use the live explorer at
[junctiongenerator.net/testnet](https://junctiongenerator.net/testnet).

For a closed-beta check-in, send the coordinator only your assigned runner ID,
role, OS/architecture, Node.js version, release tag and commit, start time, and
the public `1QGC...` address if you participate. Never send
`participant-identity.json`, a wallet keystore, private provider output, or raw
logs containing credentials. The `deploy/ops/closed-beta-checkin.template.json`
template belongs to the archived Google/Fly closed-beta runbook; it is not part
of the current provider-neutral onboarding funnel. Use the
[independent review program](../../../docs/public/JGC_INDEPENDENT_REVIEW_PROGRAM.md)
and [review pack](../../../docs/mainnet/REVIEW_PACK.md) instead.

On Windows, if PowerShell says that `npm.ps1` cannot be loaded because script
execution is disabled, use `npm.cmd` wherever this guide invokes `npm`.

### Start automatically on Windows

From `packages/jgc-node`, run:

```text
npm run windows:install
```

This builds the node with the active supported Node.js executable, registers a
per-user Windows scheduled task that starts the participant node after sign-in,
starts the node now, and creates a branded `JGC Node On-Off` shortcut on the
desktop. A companion interactive task opens a `JGC Node Activity` window with
live network, height, peer, role, uptime, and producer information. The node
task runs with normal user permissions and keeps the status and peer ports bound
to loopback unless you explicitly change the node configuration. If you use
`-AtStartup`, the node starts at boot and the visible activity window starts at
sign-in.

For an owner rehearsal, install the address-bound participant-recorder
configuration provided by the monitor on every participating computer. Confirm
the local status address before accepting the configuration: it must be that
machine's intended `1QGC...` address. A recorder uploads only sanitized status;
it does not start, stop, or modify the node. Never enroll a machine you suspect
is compromised—rebuild and independently check it first.

Use the desktop shortcut to switch the node off or on. Off closes the activity
window and disables both tasks so the node remains off after a restart; on
re-enables automatic startup and launches the node and activity window
immediately. Windows displays a short confirmation for each action. Older
installations without the activity task still switch the node and can be
upgraded by running `npm run windows:install` again.

To remove the scheduled task and shortcut without deleting chain data or a
participant identity, run:

```text
npm run windows:uninstall
```

### Linux desktop switch and visible terminal

On Cinnamon or GNOME, run this from `packages/jgc-node`:

```text
npm run linux:install
```

This creates a `JGC Node On-Off.desktop` launcher, a per-user
`jgc-node.service`, and a graphical-session autostart entry. When user systemd
is available, the service keeps the participating node alive and restarts it
after an unexpected exit; otherwise the launcher opens a GNOME Terminal showing
the node's live output. Turning it off cleanly stops supervision and disables
automatic startup. The launcher waits for PR55 participant status—network,
role, participation, address, and at least one peer—before reporting success.
It preserves `data/testnet` and its participant identity.

Use `bash scripts/linux/Install-JgcNodeDesktop.sh --no-start` to install the
launcher without starting it, or `npm run linux:uninstall` to remove the
launchers and autostart while keeping local node data.

## Check that it is working

While the node is running, open
[http://127.0.0.1:7777/status](http://127.0.0.1:7777/status) in a browser.
Look for:

- `"running": true`
- `"network": "jgtc-testnet-v2"`
- `"peerCount": 1` or higher
- `"role": "participant"`, `"participating": true`, and the intended public
  `1QGC...` address for an owner participant-recorder
- `"producer": { "enabled": false, ... }`

An ordinary observer can instead run `npm run testnet:public` with the same
`JGC_SEEDS`; it reports `"role": "back-checker"` and `"participating": false`.
The status endpoint is loopback-only by default, so neither mode exposes
private key material. On a non-loopback bind, `/status` is hidden — use
`/explorer` instead.

The designated producer targets one block every ten minutes and includes signed
pilot participation receipts. In the retired pilot a single anchor seed kept
the chain advancing when no outside participant was online; the current
provider-neutral design requires at least three independently operated failure
domains before any production claim.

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

The default runner is intentionally outbound-only. Operating a public seed is
an advanced task: put TLS/WSS on TCP 443 in front of the node, publish an
`--advertise wss://...` address, keep the status endpoint private, use
persistent storage and backups, and monitor peer health and disk integrity.
Do not expose raw TCP 19444 or status port 7777 directly to the internet.

See [`../deploy/selfhosted/README.md`](../deploy/selfhosted/README.md) for the
current provider-neutral seed design (three independent failure domains) and
[`STORAGE-RECOVERY.md`](STORAGE-RECOVERY.md) before backup, restore, reset, or
recovery work. [`../deploy/README.md`](../deploy/README.md) is the archived
Google/Fly pilot record.

## Get help

When reporting a problem, include your operating system, Node.js version, the
startup command, and the error text. Do not post wallet keystores, private keys,
tokens, or environment files.

Open an issue at
[github.com/topnodrog/junctiongenerator/issues](https://github.com/topnodrog/junctiongenerator/issues).
