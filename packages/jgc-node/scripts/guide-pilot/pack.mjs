// Run from packages/jgc-node after npm ci --ignore-scripts.
// A verified Node Windows archive is optional. Without it, stage JS only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const path = (...parts) => join(root, ...parts);
mkdirSync(path(".tmp"), { recursive: true });
const build = mkdtempSync(path(".tmp", "guide-pilot-"));
const kit = join(build, "Guide Check");
const dest = (...parts) => join(kit, ...parts);
const archive = process.argv[2];
function copyText(from, to, ending = "\n") {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, readFileSync(from, "utf8").replace(/\r?\n/g, ending));
}
const config = join(build, "tsconfig.json");
writeFileSync(config, JSON.stringify({
  extends: path("tsconfig.json"), include: [],
  files: ["network/transport", "network/node", "network/designated-producer", "broker/assigned-work", "miner/miner"]
    .map(entry => path("src", entry + ".ts")),
  compilerOptions: { outDir: dest("dist"), declaration: false, declarationMap: false, sourceMap: false, newLine: "lf" },
}));
execFileSync(process.execPath, [path("node_modules/typescript/bin/tsc"), "-p", config], { stdio: "inherit" });
if (existsSync(dest("dist/wallet"))) throw Error("Unexpected wallet dependency");
writeFileSync(dest("package.json"), '{"private":true,"type":"module"}\n');
for (const name of ["batch.mjs", "network.mjs", "start.mjs", "terminal.mjs", "guides.json"]) {
  const item = "scripts/guide-pilot/" + name;
  copyText(path(item), dest(item));
}
for (const pkg of ["ws", "@noble/post-quantum", "@noble/hashes", "@noble/ciphers", "@noble/curves"]) {
  const folder = "node_modules/" + pkg;
  cpSync(path(folder), dest(folder), { recursive: true, filter: p =>
    statSync(p).isDirectory() || /^(LICENSE|package\.json|.+\.m?js)$/.test(basename(p)) });
  if (!existsSync(dest(folder, "LICENSE"))) throw Error("Missing dependency notice");
}
copyText(path("scripts/guide-pilot/README.md"), dest("Read me.md"));
let runtime = process.execPath;
const tar = join(process.env.SystemRoot ?? "", "System32", "tar.exe");
if (archive) {
  const name = "node-v24.22.3-win-x64";
  const expected = "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f";
  if (process.platform !== "win32" || createHash("sha256").update(readFileSync(archive)).digest("hex") !== expected)
    throw Error("Expected the pinned Node.js Windows x64 archive");
  execFileSync(tar, ["-xf", resolve(archive), "-C", kit, "--strip-components", "1", name + "/node.exe", name + "/LICENSE"]);
  runtime = dest("node.exe");
  copyText(path("scripts/guide-pilot/Guide Check.cmd"), dest("Guide Check.cmd"), "\r\n");
}
execFileSync(runtime, ["scripts/guide-pilot/start.mjs", "local"], { cwd: kit, stdio: "inherit" });
if (archive) {
  const zip = join(build, "Guide-Check-Windows-x64.zip");
  execFileSync("python", ["-I", path("scripts/guide-pilot/archive.py"), kit, zip]);
  console.log("ZIP SHA-256", createHash("sha256").update(readFileSync(zip)).digest("hex"));
}
if (!process.env.CI) console.log("Private staging folder", build);
