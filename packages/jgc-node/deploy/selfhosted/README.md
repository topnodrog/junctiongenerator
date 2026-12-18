# Run a self-hosted JGTC testnet seed

Use a Linux host and DNS name under your control. This kit runs the zero-value
`jgtc-testnet-v2` pilot. It cannot launch mainnet. One operator can rehearse
the steps. Independent operators must establish their own results.

## Prepare the host

Use a reviewed commit, Debian or Ubuntu, Docker with Compose, Bash, Node.js 22
or 24, `ufw`, `curl` and OpenSSL. Point the hostname at the host. Check the
existing firewall and preserve administrative access before installation.
The installer adds rules for ports 80 and 443 and denies direct node ports.
It does not enable the firewall or remove earlier rules.

| TCP port | Access | Purpose |
| --- | --- | --- |
| 80 | Public | HTTP redirect and certificate validation |
| 443 | Public | Caddy TLS, WebSocket peers, `/healthz` and aggregate `/explorer` |
| 19444, 7778 | Host loopback | Caddy upstreams for P2P and public reads |
| 7777 | Container loopback only | Operator status and local balance |

```text
cd packages/jgc-node/deploy/selfhosted
cp env.example .env
chmod 600 .env
```

Edit the six plain settings. Use the same DNS name for TLS and the advertised
`wss://` address. Enter approved bootstrap addresses in `JGC_SEEDS`. Use an
explicit empty `JGC_SEEDS=` for an isolated first seed. A waiting node at
genesis supplies no evidence of synchronization or block production. Keep both
role flags false for an observer. Only the designated testnet producer should
enable production. No wallet, key or reset setting belongs in this file.

## Start and check

Run `./install.sh` with the permissions needed for Docker and the host firewall.
Run `./verify.sh` after DNS and certificate issuance. The checks cover network
identity, genesis, supply flag, WebSocket upgrade, TLS expiry and private routes.
Repeat from a separate connection to check the public edge. A failed check
blocks distribution. Keep DNS names, endpoints, logs and operator details private.

Copy `inventory.example.json` to the ignored `inventory.json` for monitoring.
Use private labels. Run `node monitor.mjs --inventory inventory.json` from a
separate host. Results follow input order. A host count does not identify
independent operators. The supply flag comes from the node. The soak collector
checks the amounts against the reward schedule.

For a coordinated observer check, give the operator the approved WSS URL
privately and agree on a nonzero checkpoint height and full block hash. Use
the [observer procedure](../../docs/RUN-A-NODE.md) to check fresh sync, offline
restart and reconnect. An ordinary observer needs no inbound public ports.

## Back up and restore

Keep the same Compose project name throughout. After a block has been written,
run `./backup.sh /var/backups/jgc`. The script pauses the running node and
reads its mounted data through its own image in a network-isolated container.
It copies only the storage manifest, block log, audit state and any current
snapshot. The archive excludes wallet and participant identity files, logs
and older archives. Keep it private, encrypt it for off-host storage and
manage any key backup separately. A failed backup may leave a partial file.
Check that the writer resumed.

1. Record a trusted height and hash. In the new backup directory, run
   `sha256sum -c SHA256SUMS` against the original checksum.
2. Extract the verified archive into a new empty directory on an isolated host.
   Never overwrite the live data or supply a reset token.
3. Run the same reviewed node version offline with the restored directory.
   Check the network, genesis, full tip hash and height before reconnecting.
   Retain the prior image and backup until the replacement passes.
4. For a disposable rehearsal, run `npm ci --ignore-scripts`, `npm run build`
   and `node --test scripts/check-seed-backup.test.mjs` from `packages/jgc-node`
   on Linux with Docker. This uses a separate volume and a signed test block.

## Launch evidence

Upgrades, reachability and backups do not close a gate. Follow the
[closure protocol](../../../../docs/mainnet/GATE_CLOSURE_PROTOCOL.md) for
release-specific records, independent review, signed builds and multi-host
soak evidence. Never post the private inventory or backup. The empty reviewer
policy and evidence ledger, placeholder proof registry and absent launch record
keep mainnet blocked. Run `npm run infra:guard` from `packages/jgc-node` to
check the active kit for disallowed infrastructure dependencies.
