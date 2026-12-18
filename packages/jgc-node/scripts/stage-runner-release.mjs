import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { execFileSync } from "child_process";
import { dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import {
  buildReleaseManifest,
  collectReleaseFiles,
  validateReleaseManifestMetadata,
} from "./release-manifest.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
const version = packageJson.version;
if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error("package.json must contain a valid release version");
}

const git = (...args) => execFileSync("git", args, { cwd: packageRoot, windowsHide: true });
const head = () => git("rev-parse", "HEAD").toString().trim();
const commit = process.argv.includes("--from-head") ? head() : process.env.JGC_RELEASE_COMMIT ?? "working-tree";
if (commit !== "working-tree") {
  if (!/^[a-f0-9]{40}$/.test(commit) || commit !== head()) {
    throw new Error("JGC_RELEASE_COMMIT must match the checked-out HEAD");
  }
  git("diff", "--quiet", "--no-ext-diff", "HEAD", "--", ".");
}
if (process.env.JGC_RELEASE_SEEDS) {
  throw new Error("Release bundles do not embed peers. Supply JGC_SEEDS at runtime.");
}

const releaseRoot = join(packageRoot, ".tmp", "release");
const bundleName = `jgc-node-v${version}`;
const bundleRoot = join(releaseRoot, bundleName);

const paths = [
  ".dockerignore",
  "Dockerfile",
  "README.md",
  "Open JGTC Wallet.cmd",
  "Join JGTC Soak.cmd",
  "RELEASE_NOTES.md",
  "compose.runner.yml",
  "docs",
  "package-lock.json",
  "package.json",
  "rust/Cargo.lock",
  "rust/Cargo.toml",
  "rust/rust-toolchain.toml",
  "rust/src",
  "scripts/compose-smoke.mjs",
  "scripts/bitcoin-regtest-smoke.mjs",
  "scripts/ethereum-local-smoke.mjs",
  "scripts/archive-runner-release.py",
  "scripts/release-sbom.py",
  "scripts/release-check.mjs",
  "scripts/release-manifest.mjs",
  "scripts/release-manifest.test.mjs",
  "scripts/stage-runner-release.mjs",
  "scripts/verify-release-bundle.mjs",
  "scripts/windows",
  "src",
  "tsconfig.json",
];

// A release labelled with a commit contains only regular Git blobs at that
// commit. Local line endings, untracked files and an old dist/ cannot enter it.
rmSync(bundleRoot, { recursive: true, force: true });
mkdirSync(bundleRoot, { recursive: true });
if (commit === "working-tree") {
  // Also used for an operator rehearsal from an extracted archive without Git.
  for (const path of paths) cpSync(join(packageRoot, path), join(bundleRoot, path), { recursive: true });
} else {
  const files = git("ls-tree", "-rz", commit, "--", ...paths).toString().split("\0").filter(Boolean);
  for (const entry of files) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\r\n\t]+)$/.exec(entry);
    if (!match) throw new Error("Release sources must be regular files");
    const [, blob, path] = match;
    const destination = join(bundleRoot, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, git("cat-file", "blob", blob));
  }
}
for (const path of paths) {
  if (!existsSync(join(bundleRoot, path))) throw new Error(`release input is missing: ${path}`);
}

execFileSync(process.execPath, [fileURLToPath(import.meta.resolve("typescript/bin/tsc")), "--project", bundleRoot],
  { cwd: packageRoot, stdio: "inherit", windowsHide: true });
const networks = await import(pathToFileURL(join(bundleRoot, "dist/config/networks.js")).href);

const baseManifest = {
  artifact: bundleName,
  version,
  commit,
  network: networks.TESTNET_NETWORK.chainId,
  genesisHash: networks.TESTNET_GENESIS_HASH,
  proofMode: networks.TESTNET_NETWORK.proofMode,
  bootstrap: "operator-supplied",
};
const manifest = buildReleaseManifest(baseManifest, collectReleaseFiles(bundleRoot));
validateReleaseManifestMetadata(manifest, bundleRoot);
writeFileSync(
  join(bundleRoot, "RELEASE-MANIFEST.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
  "utf8",
);

console.log(bundleRoot);
