"""Build a CycloneDX 1.6 inventory from the two lockfiles in a staged runner."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import tomllib
from urllib.parse import quote


def npm_component(path, package):
    name = package.get("name") or path.rsplit("node_modules/", 1)[-1]
    version = package["version"]
    component = {
        "type": "library",
        "bom-ref": f"npm:{path}",
        "name": name,
        "version": version,
        "purl": f"pkg:npm/{quote(name, safe='/')}@{quote(version, safe='')}",
    }
    # Preserve installation positions, including nested copies of the same version.
    # Some entries in the npm lock have no integrity field.
    if integrity := package.get("integrity"):
        hashes = []
        for token in integrity.split():
            algorithm, encoded = token.split("-", 1)
            if algorithm not in {"sha1", "sha256", "sha384", "sha512"}:
                raise ValueError(f"unsupported integrity algorithm for {path}: {algorithm}")
            digest = base64.b64decode(encoded, validate=True)
            if len(digest) != hashlib.new(algorithm).digest_size:
                raise ValueError(f"invalid {algorithm} integrity for {path}")
            hashes.append({"alg": algorithm.upper().replace("SHA", "SHA-"), "content": digest.hex()})
        component["hashes"] = sorted(hashes, key=lambda item: (item["alg"], item["content"]))
    return component


def cargo_component(package):
    name, version = package["name"], package["version"]
    component = {
        "type": "library",
        "bom-ref": f"cargo:{name}@{version}",
        "name": name,
        "version": version,
    }
    if "source" in package:
        if package["source"] != "registry+https://github.com/rust-lang/crates.io-index":
            raise ValueError(f"review source identification for {name}: {package['source']}")
        if not re.fullmatch("[0-9a-f]{64}", package["checksum"]):
            raise ValueError(f"invalid Cargo checksum for {name}")
        component["purl"] = f"pkg:cargo/{quote(name, safe='')}@{quote(version, safe='')}"
        component["hashes"] = [{"alg": "SHA-256", "content": package["checksum"]}]
    return component


def verified_lock_bytes(bundle, manifest, path):
    data = (bundle / path).read_bytes()
    digests = [entry["sha256"] for entry in manifest["files"] if entry["path"] == path]
    if digests != [hashlib.sha256(data).hexdigest()]:
        raise ValueError(f"{path} must match exactly one release manifest entry")
    return data


def inventory(bundle):
    manifest_bytes = (bundle / "RELEASE-MANIFEST.json").read_bytes()
    manifest = json.loads(manifest_bytes)
    npm = json.loads(verified_lock_bytes(bundle, manifest, "package-lock.json"))
    cargo = tomllib.loads(verified_lock_bytes(bundle, manifest, "rust/Cargo.lock").decode("utf-8"))
    if npm["lockfileVersion"] != 3 or cargo["version"] != 4:
        raise ValueError("unsupported lockfile version")
    root = npm["packages"][""]
    if root["version"] != manifest["version"]:
        raise ValueError("release and package versions differ")
    components = [npm_component(path, entry) for path, entry in npm["packages"].items() if path]
    components.extend(cargo_component(entry) for entry in cargo["package"])
    if len({item["bom-ref"] for item in components}) != len(components):
        raise ValueError("duplicate component identifier")
    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.6",
        "version": 1,
        "metadata": {
            "lifecycles": [{"phase": "build"}],
            "component": {
                "type": "application", "name": root["name"], "version": root["version"],
                "properties": [
                    {"name": "jgc:release:commit", "value": manifest["commit"]},
                    {"name": "jgc:release:manifest:sha256", "value": hashlib.sha256(manifest_bytes).hexdigest()},
                ],
            },
        },
        "components": sorted(components, key=lambda item: item["bom-ref"]),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_bytes((json.dumps(inventory(args.bundle), indent=2) + "\n").encode("utf-8"))
