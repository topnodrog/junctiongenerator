# <img src="src/app/icon.svg" width="34" alt=""> Junction Generator

**Search technical documents on your own device.** Find a source line in a stack of notes, see which words matched and reproduce the result from a terminal. The browser and command-line tool share a small [ranking function](src/lib/search.mjs).

[Try the website](https://junctiongenerator.net) · [Contribute](CONTRIBUTING.md) · [See test runs](https://github.com/topnodrog/junctiongenerator/actions/workflows/website-ci.yml) · [Report a security issue](SECURITY.md)

## Try it in a clean checkout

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

## Why reproducibility matters

Junction Generator explores how to check work done on different machines. In a [recorded experiment](https://github.com/topnodrog/junctiongenerator/actions/runs/49243071258/attempts/1), Linux and Windows split 29 public guides across six topics. A fresh job recomputed all 174 scores. The [method and receipts](https://github.com/topnodrog/junctiongenerator/blob/5b616ddfbe31c8f41ccc0412b56e4cf83a5695bf/docs/PUBLIC_WORK.md) document an earlier ranking algorithm on project-controlled GitHub runners. That run establishes reproducibility for those inputs only.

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
