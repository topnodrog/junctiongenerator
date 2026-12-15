// Run from packages/jgc-node. Keep the raw Jest report on the runner.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { suiteDigest } from "../dist/config/gate-ci.js";

const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
const expected = execFileSync("git", ["ls-files", "-z", "--", "src/tests/*.test.ts"], { encoding: "utf8" })
  .split("\0").filter(Boolean);
if (!expected.length || report.success !== true || report.numPassedTestSuites !== expected.length ||
    report.numTotalTestSuites !== expected.length || report.numTotalTests !== report.numPassedTests ||
    report.numPendingTests !== 0 || report.numTodoTests !== 0 || report.numFailedTests !== 0 ||
    !Array.isArray(report.testResults) || report.testResults.length !== expected.length) {
  throw Error("A complete, passing Jest report is required");
}
let passed = 0;
const paths = report.testResults.map(test => {
  const assertions = test.assertionResults;
  if (!isAbsolute(test.name) || test.status !== "passed" || !Array.isArray(assertions) ||
      !assertions.length || assertions.some(item => item.status !== "passed")) {
    throw Error("Every suite must run at least one test with no failures or skips");
  }
  passed += assertions.length;
  return relative(process.cwd(), test.name).split(sep).join("/");
});
const digest = suiteDigest(paths);
if (passed !== report.numPassedTests || digest !== suiteDigest(expected)) {
  throw Error("Executed tests do not match the tracked node suites");
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + digest + "\n");
console.log(passed, "tests passed across", expected.length, "tracked suites. SHA-256", digest);
