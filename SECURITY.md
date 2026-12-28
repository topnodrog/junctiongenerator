# Security policy

**Last updated:** 2026-12-15
The local document search and its website are open for review. JGTC is experimental and has no monetary value. JGC mainnet remains blocked. The original deployer of legacy JGT on Base is compromised and must never be used.

## Supported scope

| Surface | In scope | Notes |
| --- | --- | --- |
| `packages/jgc-node` | Yes | Consensus, P2P transport/sessions, storage, wallet, proof verification, launcher and release tooling. |
| `worker/` (separate Cloudflare Worker) | Yes | Legacy forms, Turnstile, rate limiting, CORS and authenticated routes. |
| `contracts/` | Reference only | Known-broken market/staking/dispenser sources are explicitly do-not-deploy. Report only if they are accidentally deployed or funded. |
| Website and document search (`src/`, `scripts/search.mjs`) | Yes | File and query privacy, unsafe rendering, CSP bypasses, exposed secrets and misleading live claims. |
| Deployment kit `packages/jgc-node/deploy/selfhosted` | Yes | Exposed private status, TLS/firewall mistakes, credential leaks. |
| Legacy `deploy/google`, `deploy/fly`, `deploy/monitor` | Archived | No longer used for new deployments; report only if an active workflow still depends on them. |

## Reporting

For document search, use a tiny invented file and query. Never attach a private file or paste a real search history.

Use [GitHub’s private vulnerability report](https://github.com/topnodrog/junctiongenerator/security/advisories/new). If unavailable, [ask the maintainer for a private channel](mailto:jgordon5240@gmail.com?subject=Junction%20Generator%20private%20report). Keep sensitive details out of email and public issues.

Include the affected commit or tag, component, reproduction steps, impact and a suggested severity in the private report. Do not include private keys, wallet keystores, bearer tokens, Turnstile secrets, database credentials or live user data.

## Response

- Acknowledgement: within 5 business days.
- Triage and severity: within 10 business days.
- Fix + regression test + public disclosure record: before the affected code is promoted to a reviewed release.
- High/critical consensus, cryptography or key-management findings block the affected mainnet gate and require re-review by an independent reviewer.

## Safe harbor

We will not pursue legal action against researchers who:

- act in good faith and avoid privacy violations, destruction of data, or service degradation;
- test only against the zero-value testnet/canary or their own local node;
- do not access, exfiltrate or retain data belonging to other people;
- report findings privately first and allow a reasonable coordinated disclosure window;
- do not use a finding to trade, promote or claim value for JGT/JGC.

This is a commitment of intent, not legal advice. Independent reviewers additionally sign the scope and conflict-of-interest terms in [`docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md`](docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md).

## Hard rules

- Never commit a private key, seed phrase, keystore, bearer token, Turnstile secret, database credential or cloud token.
- Route only `/healthz`, aggregate `/explorer` and the P2P WebSocket. Keep `/status` and `/balance` private. Older reports and logs may contain addresses or operator details. Review them privately before sharing any excerpt.
- Never waive a mainnet gate. Gate evidence must be signed and reproducible ([`docs/mainnet/GATE_CLOSURE_PROTOCOL.md`](docs/mainnet/GATE_CLOSURE_PROTOCOL.md)).
- Never rewrite chain history. Before economic activation, abandon the chain ID and create a new reviewed genesis; after activation, use a versioned consensus upgrade.
