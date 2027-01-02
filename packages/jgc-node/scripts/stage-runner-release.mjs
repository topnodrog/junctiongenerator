import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { execFileSync } from "child_process";
import { dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import {
  buildReleaseManifest,
  collectReleaseFiles,
  stageCommittedInputs,
  validateReleaseManifestMetadata,
} from "./release-manifest.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releaseRoot = join(packageRoot, ".tmp", "release");
const inputs = join(releaseRoot, "inputs");
rmSync(releaseRoot, { recursive: true, force: true });
mkdirSync(inputs, { recursive: true });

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

const commit = process.env.JGC_RELEASE_COMMIT ?? "working-tree";
if (commit === "working-tree") {
  // Local rehearsals also run from an extracted package with no Git checkout.
  for (const path of paths) {
    const destination = join(inputs, path);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(packageRoot, path), destination, { recursive: true });
  }
} else {
  stageCommittedInputs(packageRoot, inputs, paths, commit);
}

const { version } = JSON.parse(readFileSync(join(inputs, "package.json"), "utf8"));
if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error("package.json must contain a valid release version");
}
const bundleName = `jgc-node-v${version}`;
const bundleRoot = join(releaseRoot, bundleName);
renameSync(inputs, bundleRoot);

// Build only the staged sources. A local dist folder may contain stale code.
execFileSync(process.execPath, [fileURLToPath(import.meta.resolve("typescript/bin/tsc")), "--project", "."],
  { cwd: bundleRoot, stdio: "inherit" });
const distRoot = join(bundleRoot, "dist");
if (!existsSync(join(distRoot, "scripts", "testnet-node.js"))) throw new Error("Missing compiled runner");
const networks = await import(pathToFileURL(join(distRoot, "config", "networks.js")).href);

const baseManifest = {
  artifact: bundleName,
  version,
  commit,
  network: networks.TESTNET_NETWORK.chainId,
  genesisHash: networks.TESTNET_GENESIS_HASH,
  proofMode: networks.TESTNET_NETWORK.proofMode,
  // Provider-neutral bootstrap list. Operators can override it for a release;
  // no Fly.io or Google-hosted hostname is baked into the runner bundle.
  seeds: (process.env.JGC_RELEASE_SEEDS
    ?? "wss://seed-a.junctiongenerator.net,wss://seed-b.junctiongenerator.net,wss://seed-c.example.net")
    .split(",").map((seed) => seed.trim()).filter(Boolean),
};
const manifest = buildReleaseManifest(baseManifest, collectReleaseFiles(bundleRoot));
validateReleaseManifestMetadata(manifest, bundleRoot);
writeFileSync(
  join(bundleRoot, "RELEASE-MANIFEST.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
  "utf8",
);

console.log(bundleRoot);
