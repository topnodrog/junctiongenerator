import result from "../../docs/evidence/guide-work/guide-results.json";
import build from "../../docs/evidence/runner-build.json";
import gates from "../../docs/mainnet/gate-status.json";

export { result, gates, build };
export const repository = "https://github.com/topnodrog/junctiongenerator";
// Keep the reproducible runner checkout separate from the later evidence and review instructions.
export const revision = build.revision;
export const source = `${repository}/blob/052e23d1cafe65e73fe03576cfe4081b6dbfb881`;
export const run = `${repository}/actions/runs/${result.run}/attempts/${result.attempt}`;
export const signed = gates.gates.filter(gate => gate.evidenceSatisfied).length;
export const documents = result.receipts.reduce((sum, batch) => sum + batch.documents, 0);
export const runDate = new Date(result.isolatedTestnet.timestamp * 1000).toLocaleDateString("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
export const checkout = `git clone --depth=1 --no-checkout ${repository}.git jg-review
cd jg-review
git fetch --depth=1 --no-tags origin ${revision} ${result.commit}
git switch --detach ${revision}
cd packages/jgc-node
npm ci --ignore-scripts`;
