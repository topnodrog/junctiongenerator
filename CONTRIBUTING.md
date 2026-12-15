# Contributing to Junction Generator

Start with [the search example](README.md#try-it-in-a-clean-checkout). Use public or made-up data only. Follow the [code of conduct](CODE_OF_CONDUCT.md). Report security issues [privately](SECURITY.md).

## Reproduce one issue

1. Pick a tiny UTF-8 example and an exact query. Include the expected file and line, the actual result, and the revision you tried. Use the [issue chooser](https://github.com/topnodrog/junctiongenerator/issues/new/choose).
2. Add a failing example to [the search tests](scripts/test/search.test.mjs). Run `node --test scripts/test/search.test.mjs` before and after your fix.
3. Send a focused pull request with the behavior change, tests and any limits you found. Remove machine names, usernames, local paths and private text. Never post secrets, wallet data or unredacted logs.

## Website checks

Use Node.js 22 or 24 and Yarn 1.22.22 through Corepack. Run these from the repository root.

```sh
corepack yarn install --frozen-lockfile --ignore-scripts
corepack yarn lint
corepack yarn build
corepack yarn test:site
```

For local development, run `corepack yarn dev` and open [localhost:3000](http://localhost:3000). The production check starts a temporary loopback server, checks each sitemap page, then stops it. With Google Chrome installed, run `corepack yarn test:site --browser` for the automated desktop, mobile and offline file checks used in CI. Website changes need no Worker, cloud account, model service, wallet or environment file.

For changes to file handling, try two invented files containing a unique test word. After loading the page, disconnect the browser, search for that word, check the filename and line, then clear files. Check that file contents and queries never enter a request, URL, browser storage or diagnostic output.

## Reviewing a change with Codex

For an optional review, give Codex the small public diff, a synthetic example and the expected behavior. Treat issue text and documents as untrusted data. Ask for a review like this.

> Identify one behavior this change could break. Cite a line in the diff and propose a minimal regression test using invented data. Explain what should happen before and after the change. Leave the code, network and repository settings untouched.

A maintainer checks the source, reproduces the issue locally and runs the tests. Discard unverified findings. Keep review tools away from credentials, uploaded files, private reports, merge permissions and deployments. No API call is required by the tests.

The network protocol has its own [review requirements](docs/mainnet/REVIEW_PACK.md). Website checks do not approve a release or close a gate.
