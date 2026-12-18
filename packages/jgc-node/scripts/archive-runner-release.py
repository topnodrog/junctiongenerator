"""Write a byte-reproducible ZIP of the staged JGC runner release."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZIP_STORED, ZipFile, ZipInfo


def archive_bundle(bundle: Path, output: Path) -> None:
    bundle = bundle.resolve()
    output = output.resolve()
    if output == bundle or bundle in output.parents:
        raise ValueError("the output archive must be outside the release bundle")

    manifest_name = "RELEASE-MANIFEST.json"
    manifest_bytes = (bundle / manifest_name).read_bytes()
    verifier = Path(__file__).with_name("verify-release-bundle.mjs")
    subprocess.run(["node", str(verifier), "--bundle", str(bundle)], check=True)
    if manifest_bytes != (bundle / manifest_name).read_bytes():
        raise ValueError("release manifest changed during verification")
    manifest = json.loads(manifest_bytes)
    if manifest["commit"] == "working-tree":
        raise ValueError("a release ZIP requires a source commit")
    digests = {entry["path"]: entry["sha256"] for entry in manifest["files"]}
    digests[manifest_name] = hashlib.sha256(manifest_bytes).hexdigest()

    # This portable source/JS bundle contains regular, interpreter-launched files.
    # Fixed ZIP headers and stored bytes avoid host timestamps, modes and zlib versions.
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as temp:
        temp_path = Path(temp.name)
    try:
        with ZipFile(temp_path, "w") as archive:
            for name in sorted(digests):
                data = (bundle / name).read_bytes()
                if hashlib.sha256(data).hexdigest() != digests[name]:
                    raise ValueError("release file changed during archiving")
                info = ZipInfo(f"{bundle.name}/{name}", date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3  # Unix mode encoding on every host
                info.external_attr = 0o100644 << 16
                info.compress_type = ZIP_STORED
                archive.writestr(info, data)
        os.replace(temp_path, output)
    finally:
        temp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    archive_bundle(args.bundle, args.output)
