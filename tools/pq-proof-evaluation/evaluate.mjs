import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL(".", import.meta.url));
const env = { ...process.env, RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS ?? "2" };
const binaryName = "jgc-pq-proof-evaluation";

function run(command, args, captureOutput = false) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", captureOutput ? "pipe" : "inherit", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed (${result.signal ?? result.status})`);
  }
  return result.stdout;
}

run("cargo", ["+1.96.0", "test", "--release", "--locked"]);
const output = run("cargo", [
  "+1.96.0", "build", "--release", "--locked", "--bin", binaryName, "--message-format=json-render-diagnostics",
], true);
const executable = output.trim().split("\n").map(line => JSON.parse(line))
  .find(message => message.reason === "compiler-artifact" && message.target.name === binaryName && message.executable)?.executable;
if (!executable) throw new Error("Cargo did not report the built verifier executable");

run(process.platform === "win32" ? "python" : "python3", ["process_tests.py", executable]);
