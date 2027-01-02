"""Run the release generators on isolated, manifest-verified bundles."""

import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile


SCRIPTS = Path(__file__).resolve().parent
GENERATE_MANIFEST = """
import {writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
const {buildReleaseManifest, collectReleaseFiles} = await import(process.argv[1]);
const dir = process.argv[2];
const fields = {artifact: basename(dir), version: '0.1.0', commit: 'a'.repeat(40),
    network: 'jgtc-testnet-v2', genesisHash: 'b'.repeat(64),
    proofMode: 'simnet-receipts-v1', seeds: ['wss://fixture.invalid']};
writeFileSync(join(dir, 'RELEASE-MANIFEST.json'),
    JSON.stringify(buildReleaseManifest(fields, collectReleaseFiles(dir))));
"""


def fixture(parent, reverse=False):
    root = parent / "jgc-node-v0.1.0"
    package = {"name": "runner-fixture", "version": "0.1.0"}
    integrity = base64.b64encode(bytes.fromhex("ab" * 32)).decode()
    packages = {"": package, "node_modules/parent": {"version": "1.0.0"},
                "node_modules/@scope/lib": {"version": "2.0.0"},
                "node_modules/parent/node_modules/@scope/lib": {
                    "version": "2.0.0", "integrity": f"sha256-{integrity}"}}
    files = {
        "package.json": json.dumps(package),
        "package-lock.json": json.dumps({"lockfileVersion": 3, "packages": packages}),
        "rust/Cargo.lock": (
            'version = 4\n[[package]]\nname = "runner"\nversion = "0.1.0"\n'
            '[[package]]\nname = "registry-crate"\nversion = "1.2.3"\n'
            'source = "registry+https://github.com/rust-lang/crates.io-index"\n'
            f'checksum = "{"cd" * 32}"\n'
        ),
    }
    for name in sorted(files, reverse=reverse):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(files[name].encode())
        stamp = 1000000000 if reverse else 1600000000
        os.utime(target, (stamp, stamp))
    subprocess.run(["node", "--input-type=module", "-e", GENERATE_MANIFEST,
                    (SCRIPTS / "release-manifest.mjs").as_uri(), str(root)], check=True)
    return root


def generate(script, bundle, output, check=True):
    return subprocess.run([sys.executable, str(SCRIPTS / script), str(bundle), str(output)],
                          capture_output=True, text=True, check=check)


class ReleaseArtifacts(unittest.TestCase):
    def test_source_inputs_use_only_regular_files_from_head(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "checkout"
            source = repo / "runner"
            target = Path(tmp) / "output"
            (source / "src").mkdir(parents=True)
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

            def git(*args):
                return subprocess.check_output([
                    "git", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                    *args,
                ], cwd=repo, env=env, text=True).strip()

            def stage(commit, *paths):
                return subprocess.run([
                    "node", "--input-type=module", "-e",
                    "const {stageCommittedInputs} = await import(process.argv[1]);"
                    "stageCommittedInputs('.', process.argv[2], process.argv.slice(4), process.argv[3]);",
                    (SCRIPTS / "release-manifest.mjs").as_uri(), str(target), commit, *paths,
                ], cwd=source, env=env, capture_output=True, text=True)

            git("init", "-q", "--template=")
            tracked = source / "src" / "two words.bin"
            data = b"binary\x00\n\xff\r\n"
            tracked.write_bytes(data)
            (repo / "outside").write_text("excluded")
            git("add", "--force", ".")
            git("commit", "-qm", "fixture")
            head = git("rev-parse", "HEAD")
            tracked.write_bytes(b"staged")
            git("add", "--update")
            tracked.write_bytes(b"edited")
            (source / "src" / "extra").write_text("untracked")
            result = stage(head, "src")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual([p for p in target.rglob("*") if p.is_file()], [target / "src" / tracked.name])
            self.assertEqual((target / "src" / tracked.name).read_bytes(), data)
            self.assertIn("must match the checked-out HEAD", stage("0" * 40, "src").stderr)
            self.assertIn("Missing release input", stage(head, "absent").stderr)

            (source / ".env.test").write_text("fixture")
            git("add", "-f", "runner/.env.test")
            git("commit", "-qm", "forbidden input")
            self.assertIn("Forbidden release input", stage(git("rev-parse", "HEAD"), ".env.test").stderr)
            self.assertFalse((target / ".env.test").exists())

            # Record a symlink in Git even on systems without symlink privileges.
            blob = git("rev-parse", "HEAD:outside")
            git("update-index", "--add", "--cacheinfo", f"120000,{blob},runner/src/link")
            git("commit", "-qm", "link")
            self.assertIn("regular release inputs", stage(git("rev-parse", "HEAD"), "src").stderr)

    def test_guide_kit_ignores_file_times_and_creation_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            files = {"Guide Check.cmd": b"test\r\n", "scripts/start.mjs": b"test\n"}
            archives = []
            for index, stamp in enumerate((1000000000, 1600000000)):
                folder = Path(tmp) / str(index)
                kit = folder / "Guide Check"
                for name in sorted(files, reverse=bool(index)):
                    path = kit / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(files[name])
                    os.utime(path, (stamp, stamp))
                output = folder / "guide.zip"
                generate("guide-pilot/archive.py", kit, output)
                with ZipFile(output) as archive:
                    self.assertEqual(archive.namelist(), ["Guide Check/" + n for n in sorted(files)])
                    for name, data in files.items():
                        self.assertEqual(archive.read("Guide Check/" + name), data)
                archives.append(output.read_bytes())
            self.assertEqual(archives[0], archives[1])

    def test_guide_kit_refuses_private_files_before_writing(self):
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp) / "Guide Check"
            kit.mkdir()
            output = Path(tmp) / "guide.zip"
            for name in (".env", "operator.mjs", "Wallet"):
                (kit / name).write_bytes(b"fixture")
                result = generate("guide-pilot/archive.py", kit, output, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists())
                (kit / name).unlink()
            private = Path(tmp) / "private"
            private.write_bytes(b"fixture")
            os.link(private, kit / "module.js")
            self.assertNotEqual(generate("guide-pilot/archive.py", kit, output, check=False).returncode, 0)
            self.assertFalse(output.exists())

    def test_archive_ignores_order_and_mtime_and_rejects_changed_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            copies = [fixture(directory / "first"), fixture(directory / "second", reverse=True)]
            archives = [directory / "first.zip", directory / "second.zip"]
            for bundle, path in zip(copies, archives):
                generate("archive-runner-release.py", bundle, path)
                expected = {p.relative_to(bundle.parent).as_posix(): p.read_bytes()
                            for p in bundle.rglob("*") if p.is_file()}
                with ZipFile(path) as archive:
                    self.assertEqual(archive.namelist(), sorted(expected))
                    for name, data in expected.items():
                        self.assertEqual(archive.read(name), data)
            original = archives[0].read_bytes()
            self.assertEqual(original, archives[1].read_bytes())
            (copies[0] / "rust/Cargo.lock").write_bytes(b"changed\n")
            failure = generate("archive-runner-release.py", copies[0], archives[0], check=False)
            self.assertNotEqual(failure.returncode, 0)
            self.assertIn("do not match", failure.stderr)
            self.assertEqual(archives[0].read_bytes(), original)

    def test_sbom_covers_both_lockfiles_and_binds_the_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            bundle = fixture(directory)
            path = directory / "runner.cdx.json"
            generate("release-sbom.py", bundle, path)
            raw = path.read_bytes()
            generate("release-sbom.py", bundle, path)
            self.assertEqual(path.read_bytes(), raw)
            document = json.loads(raw)
            components = {entry["bom-ref"]: entry for entry in document["components"]}
            nested = "npm:node_modules/parent/node_modules/@scope/lib"
            self.assertEqual(list(components), sorted([
                nested, "npm:node_modules/@scope/lib", "npm:node_modules/parent",
                "cargo:runner@0.1.0", "cargo:registry-crate@1.2.3",
            ]))
            self.assertEqual(components[nested]["purl"], "pkg:npm/%40scope/lib@2.0.0")
            self.assertEqual(components[nested]["hashes"], [{"alg": "SHA-256", "content": "ab" * 32}])
            crate = components["cargo:registry-crate@1.2.3"]
            self.assertEqual(crate["purl"], "pkg:cargo/registry-crate@1.2.3")
            self.assertEqual(crate["hashes"], [{"alg": "SHA-256", "content": "cd" * 32}])
            metadata = document["metadata"]["component"]
            properties = {p["name"]: p["value"] for p in metadata["properties"]}
            self.assertEqual(properties["jgc:release:commit"], "a" * 40)
            digest = hashlib.sha256((bundle / "RELEASE-MANIFEST.json").read_bytes()).hexdigest()
            self.assertEqual(properties["jgc:release:manifest:sha256"], digest)


    def test_sbom_rejects_changed_or_ambiguous_lockfiles(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            bundle = fixture(directory)
            output = directory / "runner.cdx.json"
            for name in ["package-lock.json", "rust/Cargo.lock"]:
                with self.subTest(lockfile=name):
                    lock = bundle / name
                    original = lock.read_bytes()
                    lock.write_bytes(original + b"\n")
                    failure = generate("release-sbom.py", bundle, output, check=False)
                    self.assertNotEqual(failure.returncode, 0)
                    self.assertIn(f"{name} must match exactly one", failure.stderr)
                    self.assertFalse(output.exists())
                    lock.write_bytes(original)
            manifest_path = bundle / "RELEASE-MANIFEST.json"
            manifest = json.loads(manifest_path.read_bytes())
            entry = next(item for item in manifest["files"] if item["path"] == "rust/Cargo.lock")
            manifest["files"].append(entry)
            manifest_path.write_bytes(json.dumps(manifest).encode())
            failure = generate("release-sbom.py", bundle, output, check=False)
            self.assertNotEqual(failure.returncode, 0)
            self.assertIn("rust/Cargo.lock must match exactly one", failure.stderr)
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
