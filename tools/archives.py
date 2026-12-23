"""Inspect locked Electron archives without extracting or running their contents."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from struct import unpack_from
import sys
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
MATRIX = json.loads((ROOT / "targets.json").read_text())
MAX_ZIP = 256 * 1024**2
MACHINES = {
    "win32": ("electron.exe", {"x64": 0x8664, "arm64": 0xAA64}),
    "linux": ("electron", {"x64": 62, "arm64": 183}),
    "darwin": ("Electron.app/Contents/MacOS/Electron", {"x64": 0x1000007, "arm64": 0x100000C}),
}


def machine(header, system):
    if system == "linux" and header.startswith(b"\x7fELF\x02\x01"):
        return unpack_from("<H", header, 18)[0]
    if system == "win32" and header.startswith(b"MZ"):
        start = unpack_from("<I", header, 60)[0]
        if header[start:start+4] == b"PE\0\0":
            return unpack_from("<H", header, start + 4)[0]
    if system == "darwin" and header.startswith(b"\xcf\xfa\xed\xfe"):
        return unpack_from("<I", header, 4)[0]
    raise ValueError("unknown executable header")


def verify(target, stream):
    data = stream.read(MAX_ZIP + 1)
    if len(data) > MAX_ZIP or sha256(data).hexdigest() != target["sha256"]:
        raise ValueError("archive size or digest mismatch")
    executable, machines = MACHINES[target["platform"]]
    with ZipFile(BytesIO(data)) as archive:
        for name in ["LICENSE", "LICENSES.chromium.html", executable]:
            if archive.namelist().count(name) != 1 or not archive.getinfo(name).file_size:
                raise ValueError("archive missing expected binary or notices")
        with archive.open(executable) as binary:
            cpu = machine(binary.read(65536), target["platform"])
        if cpu != machines[target["arch"]]:
            raise ValueError("wrong binary architecture")
    print(target["id"], "verified ZIP SHA-256, notices and CPU", hex(cpu), "(not executed)", flush=True)


def main():
    targets = {target["id"]: target for target in MATRIX["targets"]}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["all", *targets])
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--directory", type=Path, help="folder of official ZIP files")
    source.add_argument("--download", action="store_true", help="fetch into memory from the pinned GitHub release")
    args = parser.parse_args()
    version = MATRIX["electron"]
    for item in targets.values() if args.target == "all" else [targets[args.target]]:
        filename = f'electron-v{version}-{item["platform"]}-{item["arch"]}.zip'
        url = f"https://github.com/electron/electron/releases/download/v{version}/{filename}"
        with (urlopen(url, timeout=90) if args.download else (args.directory / filename).open("rb")) as stream:
            verify(item, stream)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError) as error:
        sys.exit(str(error))
