# Website security and recovery

This describes the repository. Production headers, injected hosting scripts and the deployed Worker must be checked separately.

## Public evidence

The pages use [recorded public results](PUBLIC_WORK.md) and the [gate report](mainnet/gate-status.json). The site links to public receipts signed with disposable test keys. It requests no wallet, local node, live peer list or personal contact information. It runs no advertising or analytics scripts. The community page keeps the existing project donation addresses behind a disclosure and labels affiliate links. RSS, email and outbound services are voluntary. Hosts and third-party destinations may still see normal request metadata.

Never publish raw logs, node URLs, machine fingerprints, participant addresses, contact records, secrets or recovery words as evidence. A hosted job is evidence of a run under this project only. Keep independent operator and security reviews separate.

## Browser policy

`src/proxy.ts` issues a fresh nonce per request. The layout renders dynamically. Production allows nonce-bearing scripts, local styles and fonts, local connections and no forms, frames, plug-ins or base URL overrides. Next.js development tooling has separate exceptions. Responses request no referrer, deny framing and disable camera, microphone and geolocation.

If a browser blocks content, inspect the failing resource before changing policy. Avoid third-party loaders and blanket exceptions. Never cache HTML across requests with different nonces.

## Separate services

Existing Worker records and endpoints remain separate. See [deployment notes](../worker/DEPLOY.md) for the dated deployment history. The repository requires rate limits, bounded requests and server validation of action- and hostname-bound Turnstile tokens before public form writes. The verification secret belongs only in the Worker. Keep the exact CORS allowlist and use dummy keys only for local tests. The old airdrop routes return HTTP 410 and `/jgt-faucet` redirects home. Never use the compromised original deployer.

The node grants no browser access to loopback or private routes. On public binds, `JGC_STATUS_ALLOWED_ORIGINS` can opt in specific HTTPS origins for `/healthz` and the aggregate `/explorer` only. The [self-hosted seed](../packages/jgc-node/deploy/selfhosted/README.md) blocks `/status` and `/balance`. Peers can still see connections and ledger data.

## Verification

- Use the pinned Yarn version, a frozen lockfile, `yarn lint`, `yarn build` and `yarn vercel:budget`. Run the [Worker tests](../.github/workflows/website-ci.yml) without production data.
- Check the production build on loopback with a clean browser. Verify fresh CSP nonces, same-origin requests only, no cookies, no layout overflow, copy controls, keyboard navigation, article links, error handling and RSS. Repeat against any proposed deployment.
- Replay the [archived scores](PUBLIC_WORK.md) and compare the public gate status to `node scripts/gate-status.mjs --check-snapshot` in a built node checkout. A mismatch blocks publication. Revert to the previous reviewed build if a deployment fails these checks.
