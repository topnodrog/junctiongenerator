# <img src="src/app/icon.svg" width="34" alt=""> Junction Generator

**Junction Generator is building decentralized AI computing infrastructure.** The aim is to share AI workloads across independently operated machines and make it possible to check their results. The current prototype demonstrates deterministic work assignment and verification. Distributed model inference remains a research goal.

[Try the website](https://junctiongenerator.net) · [Contribute](CONTRIBUTING.md) · [See test runs](https://github.com/topnodrog/junctiongenerator/actions/workflows/website-ci.yml) · [Report a security issue](SECURITY.md)

[Join the Windows testnet soak](docs/WINDOWS_SOAK.md) · Check your PC offline, then request a private time slot to test sync, restart and reconnect. This read-only test needs no wallet and submits no work.

## What runs today

In a [recorded search](https://github.com/topnodrog/junctiongenerator/actions/runs/52135083230/attempts/2), Windows and macOS each scored ten public guides and Linux scored nine. A fresh Windows machine checked all three signatures, recalculated all 174 scores and verified that one isolated test block survived a restart. A [second run](https://github.com/topnodrog/junctiongenerator/actions/runs/52227299726/attempts/1) returned the same scores.

[Open the six top matches](docs/evidence/guide-pilot/README.md) or [replay the check offline](docs/evidence/guide-pilot/README.md#check-the-work). The project controlled these GitHub-hosted machines. The calculation is reproducible. Independent operation, private inputs and general AI inference need separate evidence.

- [Work assignment](docs/mainnet/ASSIGNED_WORK.md) covers job commitments, worker leases and deterministic replay.
- [Verification research](packages/jgc-node/docs/BACK-CHECKER-ARCHITECTURE.md) explores how hardware differences affect the checks a verifier can make.
- [Local document search](src/lib/search.mjs) is an open-source example you can run without a peer or a model. It uses a simpler ranking method than the distributed experiment.

## Try the local demo

Use Node.js 22 or 24. The search tool has no package dependencies, API keys or accounts.

```sh
git clone https://github.com/topnodrog/junctiongenerator.git
cd junctiongenerator
node scripts/search.mjs "checksum failure"
node --test scripts/test/search.test.mjs
```

The example searches [eight public passages](src/lib/samples.json) and returns four matches. The first points to [the storage recovery guide, lines 33–35](https://github.com/topnodrog/junctiongenerator/blob/56be77b263dab9a5ffa0c043691bfadd8887019e/packages/jgc-node/docs/STORAGE-RECOVERY.md#L33-L35). Add file paths to search your own text one line at a time.

```sh
node scripts/search.mjs "deterministic" packages/jg-codegen/README.md
```

- Each distinct matching word counts once. Ties preserve input order. The tool retrieves text and never generates an answer.
- Choose up to 20 UTF-8 `.md` or `.txt` files totaling 1 MiB. Search uses exact words, so synonyms and partial words can miss.
- The web tool processes your selection in memory. Clear files when finished. The terminal prints matching text to standard output and your shell may save commands. Use invented data in public reports.

## Repository map

| Component | Start here |
| --- | --- |
| Browser search and command line | [Implementation](src/components/Search.tsx) · [Local setup and review](CONTRIBUTING.md) |
| Deterministic code generation | [Typed schemas, source generation and manifests](packages/jg-codegen/README.md) |
| Network research | [Experimental node](packages/jgc-node/README.md) · [Evidence requirements](docs/mainnet/GATE_CLOSURE_PROTOCOL.md) · [Gate status](docs/mainnet/gate-status.json) |
| Earlier services and contracts | [History and safety warnings](docs/PROJECT_HISTORY.md) |

**Network launch is paused.** JGTC has no monetary value. No JGC mainnet has launched. Search works without the test network or a wallet. Never fund the legacy JGT contracts on Base.

> **Original deployer wallet (COMPROMISED — DO NOT USE):** `0x5f89d06E0D4dBe3C125a49FD9213624aD8a991d4`

## Licensing

The [ISC license](LICENSE) covers the root website and document search, including its CLI and tests. [@jg/codegen](packages/jg-codegen/LICENSE) also uses ISC. The [Rust verifier](packages/jgc-node/rust/Cargo.toml) and MIT-marked contract sources retain their own terms. [Bundled fonts](src/app/fonts/OFL.txt) use the SIL Open Font License. The separately packaged [node](packages/jgc-node/package.json) declares no package license. This notice does not relicense the node, other subprojects or third-party material.
