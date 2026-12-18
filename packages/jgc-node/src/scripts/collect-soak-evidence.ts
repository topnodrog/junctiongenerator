import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { evaluateExplorerEvidence, parseExplorerEvidence } from "../ops/soak-evidence.js";

const DEFAULT_EXPLORER_URL = "http://127.0.0.1:7777/explorer";

function valueAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function positiveInteger(raw: string | undefined, fallback: number, flag: string): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${flag} must be a positive integer`);
  return parsed;
}

// Do not print endpoints, private paths, response fragments or stack traces.
let step = "checking the endpoint and options";
try {
  const args = process.argv.slice(2);
  const url = new URL(valueAfter(args, "--url") ?? DEFAULT_EXPLORER_URL);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/explorer"
      || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Use a public HTTPS or loopback /explorer endpoint without credentials or query parameters");
  }
  const timeoutMs = positiveInteger(valueAfter(args, "--timeout-ms"), 15_000, "--timeout-ms");
  step = "fetching /explorer (HTTPS or loopback, no redirects)";
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs), redirect: "error",
  });
  if (!response.ok) throw new Error(`explorer returned HTTP ${response.status}`);

  if (!response.body) throw new Error("missing explorer snapshot");
  let size = 0;
  const chunks: Uint8Array[] = [];
  for await (const bytes of response.body) {
    size += bytes.byteLength;
    if (size > 64 * 1024) throw new Error("oversized explorer snapshot");
    chunks.push(bytes);
  }
  step = "validating the aggregate testnet snapshot";
  const snapshot = parseExplorerEvidence(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  const report = evaluateExplorerEvidence(snapshot);
  const evidence = { collectedAt: new Date().toISOString(), source: local ? "loopback" : "https", snapshot, report };

  step = "saving local evidence";
  const outputPath = resolve(valueAfter(args, "--output") ?? ".tmp/pilot-evidence/soak-current.json");
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

  const append = valueAfter(args, "--append");
  if (append) {
    const historyPath = resolve(append);
    mkdirSync(dirname(historyPath), { recursive: true });
    appendFileSync(historyPath, `${JSON.stringify(evidence)}\n`, "utf8");
  }

  console.log(`JGTC soak evidence: ${report.status.toUpperCase()} (${report.summary.passed} pass, ${report.summary.warnings} warn, ${report.summary.failures} fail)`);
  console.log(`height ${report.observed.height}; ${report.observed.settlementsCompleted} settlements; ${report.observed.participantCount} current-epoch contribution keys`);
  for (const check of report.checks.filter(item => item.severity !== "pass")) {
    console.error(`${check.severity.toUpperCase()} ${check.id}: ${check.message}`);
  }
  process.exitCode = report.status === "fail" ? 1 : 0;
} catch {
  console.error("Soak collection failed while " + step + ".");
  process.exitCode = 2;
}
