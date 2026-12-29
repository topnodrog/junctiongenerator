import { createHash } from "node:crypto";
import type { GateArtifact } from "./mainnet-launch-control.js";

export const CI_ATTEMPT = /^https:\/\/github\.com\/topnodrog\/junctiongenerator\/actions\/runs\/([1-9]\d{0,18})\/attempts\/([1-9]\d{0,5})$/;
const repo = "topnodrog/junctiongenerator";
const project = (path: string) => fetch("https://api.github.com/repos/" + repo + path,
  { redirect: "error", signal: AbortSignal.timeout(15000) });

// A green workflow may have run before a required suite even existed.
export async function releaseSuites(commit: string): Promise<Set<string>> {
  const paths = new Set<string>();
  try {
    const response = await project("/git/trees/" + commit + "?recursive=1");
    if (!response.ok) return paths;
    const result = await response.json() as { truncated: boolean; tree: unknown[] };
    if (result.truncated !== false || !Array.isArray(result.tree)) return paths;
    for (const entry of result.tree) {
      const file = entry as { type: string; mode: string; size: number; path: string };
      if (file?.type === "blob" && (file.mode === "100644" || file.mode === "100755")
          && Number.isSafeInteger(file.size) && file.size > 0 && typeof file.path === "string"
          && file.path.startsWith("packages/jgc-node/src/tests/") && file.path.endsWith(".test.ts")) {
        paths.add(file.path.slice("packages/jgc-node/".length));
      }
    }
  } catch { paths.clear(); }
  return paths;
}

type Step = { name: string; status: string; conclusion: string };
type Job = Step & { run_id: number; run_attempt: number; head_sha: string; labels: string[]; steps: Step[] };
export type VerifiedAttempt = { kind: "node" | "release"; digest: string };

// Portable paths only. The full Jest report (including local paths) stays on the runner.
export function suiteDigest(paths: Iterable<string>): string {
  return createHash("sha256").update(JSON.stringify([...paths].sort())).digest("hex");
}

// Hash the same three newline-terminated digest lines as the release comparison.
export function rebuildDigest(artifacts: readonly GateArtifact[]): string {
  const inputs = ["release-archive", "release-manifest", "sbom"];
  return createHash("sha256").update(inputs.map(kind => artifacts.find(a => a.kind === kind)!.sha256 + "\n").join("")).digest("hex");
}

// Pull requests normally check out a generated merge. A successful run can also
// contain skipped jobs. Require the actual steps from one complete attempt.
export async function successfulAttempt(url: string, commit: string): Promise<VerifiedAttempt | null> {
  const match = CI_ATTEMPT.exec(url);
  if (!match) return null;
  const [, id, attempt] = match;
  const path = "/actions/runs/" + id + "/attempts/" + attempt;
  const success = (s: Step) => s.status === "completed" && s.conclusion === "success";
  try {
    const response = await project(path);
    if (!response.ok) return null;
    const run = await response.json() as Step & { path: string; event: string; id: number; run_attempt: number;
      repository: { full_name: string }; head_repository: { full_name: string }; head_sha: string };
    const node = run.path === ".github/workflows/jgc-node-ci.yml";
    if (String(run.id) !== id || String(run.run_attempt) !== attempt || !success(run) || run.head_sha !== commit
        || run.repository.full_name !== repo || run.head_repository.full_name !== repo
        || (run.event !== "push" && run.event !== "workflow_dispatch")
        || (!node && run.path !== ".github/workflows/jgc-node-release.yml")) return null;
    const history = await project(path + "/jobs");
    if (!history.ok) return null;
    const { total_count, jobs } = await history.json() as { total_count: number; jobs: Job[] };
    if (!Array.isArray(jobs) || total_count !== jobs.length) return null;
    function completed(name: string, os: string, ...steps: string[]) {
      const matches = jobs.filter(job => job.name === name);
      const [j] = matches;
      return matches.length === 1 && success(j)
        && j.run_id === run.id && j.run_attempt === run.run_attempt
        && j.head_sha === commit && j.labels.length === 1 && j.labels[0] === os
        && steps.every(step => {
          const items = j.steps.filter(s => s.name === step);
          return items.length === 1 && success(items[0]);
        });
    }
    if (node) {
      const prefix = "Consensus and genesis vectors / ";
      const names = new Set(jobs.filter(j => /^Node [0-9]+ \/ /.test(j.name))
        .flatMap(j => j.steps.map(s => s.name).filter(name => name.startsWith(prefix))));
      const [vectors] = names;
      const digest = vectors?.slice(prefix.length);
      if (names.size !== 1 || !digest || !/^[a-f0-9]{64}$/.test(digest)) return null;
      // All five jobs in the release matrix must have run. One Linux version cannot replace the others.
      const tested = ["ubuntu-latest", "windows-latest", "macos-latest"].every(os =>
        (os === "ubuntu-latest" ? [20, 22, 24] : [20]).every(version =>
          completed("Node " + version + " / " + os, os, "Run all node suites", "Check suite coverage", vectors)));
      return tested && completed("Rust/WASM verifier", "ubuntu-latest", "Strict proof admission and complete block validation")
        ? { kind: "node", digest } : null;
    }
    for (const os of ["ubuntu-22.04", "ubuntu-24.04", "windows-latest"]) {
      if (!completed("Clean runner build / " + os, os, "Generate the ZIP and dependency inventory")) return null;
    }
    const compare = "Compare independent runner archives and inventories";
    const prefix = "Rehearse the extracted runner / ";
    const step = jobs.find(j => j.name === compare)?.steps.find(s => s.name.startsWith(prefix));
    const digest = step?.name.slice(prefix.length);
    if (!digest || !/^[a-f0-9]{64}$/.test(digest)
        || !completed(compare, "ubuntu-24.04", "Compare every byte of both deliverables", prefix + digest)) return null;
    return { kind: "release", digest };
  } catch { return null; }
}
