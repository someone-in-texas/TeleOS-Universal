"""Build a local, unprivileged update channel marker with a native C compiler."""
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import tempfile
from hashlib import sha256

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import ROOT, MATRIX, MACHINES, machine


def check(ok):
    if not ok:
        raise ValueError("Check the local channel helper sources, CPU and output folder")


def read(path, limit):
    check(path.resolve() == path and path.is_file() and path.stat().st_nlink == 1 and
          0 < path.stat().st_size <= limit)
    return path.read_bytes()


def build(target, work, out):
    exe = "teleos-channel.exe" if sys.platform == "win32" else "teleos-channel"
    source = read(ROOT / "native/channels.c", 65536)
    (work / "channels.c").write_bytes(source)
    if sys.platform == "win32":
        args = ["cl", "/nologo", "/std:c11", "/O2", "/W4", "/WX", "/MT", "/utf-8",
                "channels.c", "/Fe:" + exe, "/link", "/Brepro"]
    else:
        args = ["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "channels.c", "-o", exe]
        if sys.platform == "darwin":
            args.extend(["-arch", "x86_64" if target["arch"] == "x64" else "arm64"])
    env = dict(os.environ, TMPDIR=str(work), TEMP=str(work), TMP=str(work),
               CLANG_MODULE_CACHE_PATH=str(work / "modules"))
    subprocess.run(args, check=True, cwd=work, stdout=sys.stderr, timeout=120, env=env)
    binary = read(work / exe, 2 * 1024**2)
    check(machine(binary[:65536], sys.platform) == MACHINES[sys.platform][1][target["arch"]])
    manifest = {"format": 1, "target": target["id"], "source": sha256(source).hexdigest(),
                "binary": sha256(binary).hexdigest()}
    encoded = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    label = sha256(encoded).hexdigest()
    dest = out / ("channel-" + label)
    check(dest.resolve() == dest)
    files = {"helper.json": encoded, exe: binary}
    if dest.exists():
        check(dest.is_dir() and {p.name for p in dest.iterdir()} == set(files) and
              all(read(dest / name, len(value)) == value for name, value in files.items()))
    else:
        ready = work / "ready"
        ready.mkdir()
        for name, value in files.items():
            (ready / name).write_bytes(value)
        (ready / exe).chmod(0o755)
        ready.rename(dest)
    return label


def main():
    arch = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(
        platform.machine().lower())
    target = next((row for row in MATRIX["targets"] if row["platform"] == sys.platform and
                   row["arch"] == arch), None)
    if not target or len(sys.argv) != 1:
        raise ValueError("Run on a supported native desktop with no arguments")
    out = ROOT / "out"
    out.mkdir(exist_ok=True)
    marker = out / ".git"
    check(out.resolve() == out and not marker.exists() and not marker.is_symlink())
    with tempfile.TemporaryDirectory(dir=out, prefix=".channel-") as work:
        print(build(target, Path(work), out))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
