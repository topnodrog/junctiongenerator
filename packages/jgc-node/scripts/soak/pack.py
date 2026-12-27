"""Build and smoke-test a fresh Windows x64 observer after npm ci --ignore-scripts."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RUNTIME = "node-v24.22.3-win-x64"
EXPECTED = "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f"
NAME = "JGTC-Soak-Windows-x64.zip"


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def assemble(work, runtime, output):
    # Compile only imports of the observer, never copy an existing dist or working directory.
    config = work / "tsconfig.json"
    config.write_text(json.dumps({
        "extends": str(ROOT / "tsconfig.json"), "include": [],
        "files": [str(ROOT / "src/network" / f"{name}.ts") for name in ("transport", "node")],
        "compilerOptions": {"outDir": str(work / "dist"), "newLine": "lf",
                            "declaration": False, "declarationMap": False, "sourceMap": False},
    }), encoding="utf-8")
    subprocess.run(["node", ROOT / "node_modules/typescript/bin/tsc", "-p", config], check=True)
    files = {"package.json": b'{"private":true,"type":"module"}' + b"\n"}
    for path in (work / "dist").rglob("*.js"):
        name = path.relative_to(work).as_posix()
        if name.split("/")[1] not in {"broker", "config", "consensus", "crypto", "network", "protocol", "storage", "types"} or "producer" in name:
            raise ValueError("Unexpected observer dependency")
        files[name] = path.read_bytes()
    for name in ("observer.mjs", "start.mjs", "Start Soak.cmd", "START HERE.txt"):
        data = (HERE / name).read_text(encoding="utf-8")
        if name.endswith(".mjs"):
            name = "scripts/soak/" + name
        else:
            data = data.replace("\n", "\r\n")
        files[name] = data.encode()
    # Only the runtime imports in the locked versions, with their notices.
    modules = {
        "ws": ["wrapper.mjs", "lib/*.js"],
        "@noble/post-quantum": ["ml-dsa.js", "_crystals.js", "utils.js"],
        "@noble/hashes": ["_u64.js", "sha3.js", "utils.js"],
        "@noble/curves": ["abstract/fft.js", "utils.js"],
    }
    for module, patterns in modules.items():
        package = ROOT / "node_modules" / module
        for pattern in ["LICENSE", "package.json", *patterns]:
            paths = list(package.glob(pattern))
            if not paths:
                raise ValueError("Missing observer dependency or license")
            for path in paths:
                files[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    with ZipFile(runtime) as node:
        for name in ("node.exe", "LICENSE"):
            files[name] = node.read(f"{RUNTIME}/{name}")
    with ZipFile(output, "x") as archive:
        for name in sorted(files):
            info = ZipInfo("JGTC Soak/" + name)  # Fixed timestamp and permissions.
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)


def build(runtime, directory):
    if sys.platform != "win32" or digest(runtime) != EXPECTED:
        raise ValueError("Use Windows and the pinned Node.js x64 ZIP")
    directory.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        work = Path(temp)
        archive = work / NAME
        assemble(work, runtime, archive)
        # Test away from the source tree so missing imports cannot resolve in the checkout.
        with tempfile.TemporaryDirectory() as clean:
            with ZipFile(archive) as kit:
                kit.extractall(clean)
            run = subprocess.run([os.environ["ComSpec"], "/d", "/c", "call", "Start Soak.cmd"],
                                 cwd=Path(clean) / "JGTC Soak", input=b"1\r\n", capture_output=True, timeout=60)
        if run.returncode or b"Offline check passed." not in run.stdout or run.stderr:
            raise RuntimeError("Extracted Windows launcher failed the isolated check")
        line = digest(archive) + "  " + NAME
        archive.rename(directory / NAME)
        (directory / "SHA256SUMS.txt").write_bytes((line + "\n").encode())
        print("Extracted Windows launcher passed its offline check.")
        print(line)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python scripts/soak/pack.py NODE_ZIP NEW_FOLDER")
    build(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve())
