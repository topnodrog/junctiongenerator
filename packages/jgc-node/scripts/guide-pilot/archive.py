"""Pack the staged Windows guide kit without host timestamps or permissions."""

from pathlib import Path
import stat
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def staged_files(path: Path):
    entry = path.lstat()
    attributes = getattr(entry, "st_file_attributes", 0)
    if stat.S_ISLNK(entry.st_mode) or attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError("Unexpected link in guide kit")
    if path.name.startswith(".") or path.name.lower() in {"operator.mjs", "wallet"}:
        raise ValueError("Unexpected private file in guide kit")
    if stat.S_ISDIR(entry.st_mode):
        for child in path.iterdir():
            yield from staged_files(child)
    elif stat.S_ISREG(entry.st_mode) and entry.st_nlink == 1:
        yield path
    else:
        raise ValueError("Unexpected guide kit entry")


def archive(kit: Path, output: Path) -> None:
    if kit.name != "Guide Check" or not kit.is_dir() or kit.resolve() in output.resolve().parents:
        raise ValueError("Expected a separate Guide Check staging folder")
    files = sorted(staged_files(kit), key=Path.as_posix)
    with ZipFile(output, "x") as target:
        for path in files:
            info = ZipInfo(path.relative_to(kit.parent).as_posix())
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            target.writestr(info, path.read_bytes(), ZIP_DEFLATED, compresslevel=9)


if __name__ == "__main__":
    archive(Path(sys.argv[1]), Path(sys.argv[2]))
