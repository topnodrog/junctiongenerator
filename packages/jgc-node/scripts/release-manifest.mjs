import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

export const RELEASE_MANIFEST_VERSION = 1;
const MANIFEST_NAME = "RELEASE-MANIFEST.json";
const FORBIDDEN_PATH = /(?:^|\/)(?:data|testnet-data|node_modules|\.git)(?:\/|$)|(?:^|\/)(?:\.env(?:\.|$)|.*\.keystore\.json$)/i;

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function portablePath(value) {
  return value.split(sep).join("/");
}

function comparePath(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertSafeRelativePath(path) {
  if (!path || /[\\:\x00-\x1f]/.test(path) || path.split("/").some(p => !p || p === "." || p === "..")) {
    throw new Error(`unsafe release path: ${path}`);
  }
}

/** Copy only regular files from the selected Git tree, including their exact stored bytes. */
export function stageCommittedInputs(root, target, paths, commit) {
  const git = (args, input) => execFileSync("git", ["--no-replace-objects", "--literal-pathspecs", ...args],
    { cwd: root, input, maxBuffer: 64 * 1024 * 1024 });
  if (!/^[a-f0-9]{40}$/.test(commit) || git(["rev-parse", "HEAD"]).toString().trim() !== commit) {
    throw new Error("JGC_RELEASE_COMMIT must match the checked-out HEAD");
  }
  const tree = git(["ls-tree", "-rz", commit, "--", ...paths]);
  const names = new TextDecoder("utf-8", { fatal: true }).decode(tree);
  const entries = names.split("\0").filter(Boolean).map(line => {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);
    if (!match) throw new Error("Expected regular release inputs");
    const [, id, path] = match;
    assertSafeRelativePath(path);
    if (FORBIDDEN_PATH.test(path)) throw new Error("Forbidden release input");
    return { id, path };
  });
  for (const path of paths) {
    if (!entries.some(e => e.path === path || e.path.startsWith(path + "/"))) throw new Error("Missing release input " + path);
  }
  // One Git process for all files. The batch protocol frames each blob by byte length.
  const data = git(["cat-file", "--batch"], entries.map(e => e.id + "\n").join(""));
  let offset = 0;
  for (const { id, path } of entries) {
    const start = data.indexOf(10, offset) + 1;
    const [oid, kind, size] = data.toString("ascii", offset, start - 1).split(" ");
    const end = start + Number(size);
    if (oid !== id || kind !== "blob" || !/^\d+$/.test(size) || data[end] !== 10) {
      throw new Error("Invalid Git release input");
    }
    const file = join(target, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data.subarray(start, end), { flag: "wx" });
    offset = end + 1;
  }
  if (offset !== data.length) throw new Error("Unexpected Git release data");
}

function walk(root, directory = root, output = []) {
  const children = readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => comparePath(a.name, b.name));
  for (const child of children) {
    const absolute = join(directory, child.name);
    const relativeName = portablePath(relative(root, absolute));
    if (child.isDirectory()) {
      walk(root, absolute, output);
    } else if (child.isFile()) {
      assertSafeRelativePath(relativeName);
      if (relativeName !== MANIFEST_NAME) output.push({ path: relativeName, sha256: sha256(readFileSync(absolute)) });
    } else {
      throw new Error(`release bundle contains unsupported filesystem entry: ${relativeName}`);
    }
  }
  return output;
}

/** Return sorted content hashes for every regular file except the manifest itself. */
export function collectReleaseFiles(bundleRoot) {
  if (!existsSync(bundleRoot) || !statSync(bundleRoot).isDirectory()) {
    throw new Error(`release bundle directory does not exist: ${bundleRoot}`);
  }
  const entries = walk(bundleRoot).sort((a, b) => comparePath(a.path, b.path));
  for (const entry of entries) {
    if (FORBIDDEN_PATH.test(entry.path)) throw new Error(`forbidden release path: ${entry.path}`);
  }
  return entries;
}

/** Hash the sorted path/hash inventory, independent of host filesystem order. */
export function releaseTreeSha256(entries) {
  const inventory = entries.map(entry => `${entry.sha256}  ${entry.path}\n`).join("");
  return sha256(Buffer.from(inventory, "utf8"));
}

export function buildReleaseManifest(base, entries) {
  if (!base || typeof base !== "object") throw new Error("release manifest base must be an object");
  if (!Array.isArray(entries)) throw new Error("release manifest entries must be an array");
  const files = entries.map(entry => {
    if (!entry || typeof entry.path !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) {
      throw new Error("release manifest contains a malformed file entry");
    }
    assertSafeRelativePath(entry.path);
    if (FORBIDDEN_PATH.test(entry.path)) throw new Error(`forbidden release path: ${entry.path}`);
    return { path: entry.path, sha256: entry.sha256 };
  }).sort((a, b) => comparePath(a.path, b.path));
  return {
    ...base,
    manifestVersion: RELEASE_MANIFEST_VERSION,
    fileCount: files.length,
    treeSha256: releaseTreeSha256(files),
    files,
  };
}

/** Validate release identity fields that describe the bundle to an operator. */
export function validateReleaseManifestMetadata(manifest, bundleRoot) {
  if (!manifest || typeof manifest !== "object") throw new Error("release manifest must be an object");
  if (typeof manifest.artifact !== "string" || !/^[A-Za-z0-9._-]+$/.test(manifest.artifact) || manifest.artifact !== basename(bundleRoot)) {
    throw new Error("release manifest artifact does not match its bundle directory");
  }
  if (typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version)) {
    throw new Error("release manifest version is malformed");
  }
  const packagePath = join(bundleRoot, "package.json");
  if (!existsSync(packagePath)) throw new Error("release bundle package.json is missing");
  const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
  if (packageJson.version !== manifest.version) throw new Error("release manifest version does not match package.json");
  if (manifest.commit !== "working-tree" && (typeof manifest.commit !== "string" || !/^[0-9a-f]{40}$/.test(manifest.commit))) {
    throw new Error("release manifest commit is malformed");
  }
  if (typeof manifest.network !== "string" || manifest.network.length === 0) throw new Error("release manifest network is missing");
  if (typeof manifest.genesisHash !== "string" || !/^[0-9a-f]{64}$/.test(manifest.genesisHash)) {
    throw new Error("release manifest genesis hash is malformed");
  }
  if (typeof manifest.proofMode !== "string" || manifest.proofMode.length === 0) throw new Error("release manifest proof mode is missing");
  if (!Array.isArray(manifest.seeds) || manifest.seeds.length === 0 || manifest.seeds.some(seed => typeof seed !== "string" || !/^wss:\/\/[^\s]+$/.test(seed))) {
    throw new Error("release manifest seeds are malformed");
  }
  return manifest;
}

/** Verify the manifest inventory and every file digest against the bundle on disk. */
export function verifyReleaseBundle(bundleRoot) {
  const manifestPath = join(bundleRoot, MANIFEST_NAME);
  if (!existsSync(manifestPath)) throw new Error(`${MANIFEST_NAME} is missing`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.manifestVersion !== RELEASE_MANIFEST_VERSION) throw new Error("unsupported release manifest version");
  if (!Array.isArray(manifest.files) || !Number.isInteger(manifest.fileCount)) throw new Error("release manifest file inventory is malformed");
  if (manifest.fileCount !== manifest.files.length) throw new Error("release manifest file count mismatch");
  const listed = manifest.files.map(entry => {
    if (!entry || typeof entry.path !== "string" || !/^[0-9a-f]{64}$/.test(entry.sha256)) throw new Error("release manifest contains a malformed file entry");
    assertSafeRelativePath(entry.path);
    if (FORBIDDEN_PATH.test(entry.path)) throw new Error(`release manifest contains forbidden path: ${entry.path}`);
    return { path: entry.path, sha256: entry.sha256 };
  });
  const sortedListed = [...listed].sort((a, b) => comparePath(a.path, b.path));
  if (JSON.stringify(listed) !== JSON.stringify(sortedListed)) throw new Error("release manifest files are not canonically sorted");
  const actual = collectReleaseFiles(bundleRoot);
  if (JSON.stringify(actual) !== JSON.stringify(listed)) throw new Error("release bundle files do not match the manifest inventory");
  if (manifest.treeSha256 !== releaseTreeSha256(actual)) throw new Error("release bundle tree digest mismatch");
  return manifest;
}
