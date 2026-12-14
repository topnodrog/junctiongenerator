import result from "../../docs/evidence/guide-work/guide-results.json";
import build from "../../docs/evidence/runner-build.json";
import gates from "../../docs/mainnet/gate-status.json";

export { result, gates, build };
export const repository = "https://github.com/topnodrog/junctiongenerator";
// Keep the reproducible runner checkout separate from the later evidence and review instructions.
export const revision = build.revision;
export const archive = "5b616ddfbe31c8f41ccc0412b56e4cf83a5695bf";
export const source = `${repository}/blob/${archive}`;
export const run = `${repository}/actions/runs/${result.run}/attempts/${result.attempt}`;
export const signed = gates.gates.filter(gate => gate.evidenceSatisfied).length;
export const documents = result.receipts.reduce((sum, batch) => sum + batch.documents, 0);
export const runDate = new Date(result.isolatedTestnet.timestamp * 1000).toLocaleDateString("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
