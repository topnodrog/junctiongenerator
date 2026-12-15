# Project history and safety notes

The [current website](../README.md) describes decentralized AI computing research and offers a local document search demo. Earlier code explores distributed work, a test network, contracts and participant services. These systems are separate from the search tool.

## Experimental network

JGC mainnet has not launched. Its launch work is paused. The JGTC pilot used a zero-value test network and the original public seeds have retired. No production rewards or token sale are active. The [allocation proposal](mainnet/PREMINE_FUNDING_DECISION.md) remains a proposal.

- [Node documentation](../packages/jgc-node/README.md) and [self-hosted deployment notes](../packages/jgc-node/deploy/selfhosted/README.md)
- [Dated engineering report](mainnet/RESECURE_REPORT.md), [review protocol](mainnet/GATE_CLOSURE_PROTOCOL.md) and [published gate status](mainnet/gate-status.json)
- [Earlier public materials](public/README.md) and [research paper](concept-paper.md)

## Legacy JGT on Base

**The original deployer wallet is compromised. Never use it.** The public address is `0x5f89d06E0D4dBe3C125a49FD9213624aD8a991d4`. Treat its keys as unsafe. Never enter a recovery phrase on a website.

| Component | Status |
| --- | --- |
| JGT token (`0x7Fe…c587`) | Legacy deployment. Verify current ownership and minters independently. |
| Dispenser (`0x6afF…f9C7`) | Historical deployment. Do not use or fund it. |
| JGTMarket and JGTStaking | Known funds and accounting defects. Do not deploy or fund. |
| JGTBatchDispenser | Failed mints can be recorded as processed. Do not deploy. |
| JGTClaimDispenser | [Historical draft](JGT_FAUCET.md). No deployment authorization. The website redirects the retired faucet path home. |

See the [script inventory and safeguards](../scripts/README.md) before examining historical tooling.

## Earlier website services

The [Worker](../worker/DEPLOY.md) contains separate forms, rate limits, owner and automation routes, and legacy campaign records. The current search tool does not post to it. The [dated website review](WEBSITE_SECURITY.md) describes the old flow. Repository code alone cannot establish what is deployed.

The [website build check](VERCEL_FUNCTION_BUDGET.md) keeps Worker files outside the root `api` directory. [The earlier README](https://github.com/topnodrog/junctiongenerator/blob/56be77b263dab9a5ffa0c043691bfadd8887019e/README.md) preserves earlier operational notes and dated test counts.
