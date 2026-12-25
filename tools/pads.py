"""Build an optional, same-CPU SDL gamepad service without downloading or installing anything."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import ROOT, MATRIX, MACHINES, machine

LOCK = json.loads((ROOT / "reference/sdl.json").read_text())
INPUTS = ("reference/sdl.json", "tools/pads.py", "tools/archives.py",
          "native/pads/CMakeLists.txt", "native/pads/main.c", "native/pads/reports.c",
          "native/pads/report_filter.c", "native/pads/report_filter.h", "native/pads/identities.c")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return sha256(data).hexdigest()


def directory(parent, name):
    path = parent / name
    path.mkdir(exist_ok=True, mode=0o700)
    marker = path / ".git"
    require(path.resolve() == path and not marker.exists() and not marker.is_symlink(),
            "expected direct build directory")
    return path


def read(path, limit):
    require(path.is_file() and path.resolve() == path and path.stat().st_nlink == 1
            and 0 < path.stat().st_size <= limit, "expected a regular build input")
    return path.read_bytes()


def virtual_only(drivers):
    require(digest(drivers) == LOCK["driversSha256"], "unreviewed SDL driver list")
    signature = b"static SDL_JoystickDriver *SDL_joystick_drivers[] = {"
    start = drivers.index(signature) + len(signature)
    end = drivers.index(b"\n};", start)
    require(drivers.count(signature) == 1 and b"&SDL_VIRTUAL_JoystickDriver," in drivers[start:end],
            "expected SDL virtual driver")
    return (drivers[:start] + b"\n    // Altered for TeleOS virtual tests. No physical drivers."
            b"\n    &SDL_VIRTUAL_JoystickDriver," + drivers[end:])


def extract(data, folder, mode):
    require(len(data) == LOCK["bytes"] and digest(data) == LOCK["sha256"], "wrong SDL archive")
    prefix = "SDL3-" + LOCK["version"] + "/"
    with tarfile.open(mode="r:gz", fileobj=BytesIO(data)) as archive:
        for item in archive:
            name = item.name.removeprefix(prefix)
            require(item.name.startswith(prefix) and item.isreg() and "\\" not in name and
                    ":" not in name and not {"", "..", "."}.intersection(name.split("/")),
                    "unexpected SDL archive member")
            dest = folder / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as stream, archive.extractfile(item) as source:
                shutil.copyfileobj(source, stream)
    require(digest((folder / "LICENSE.txt").read_bytes()) == LOCK["licenseSha256"], "wrong SDL notice")
    if mode == "virtual":
        drivers = folder / "src/joystick/SDL_joystick.c"
        drivers.write_bytes(virtual_only(drivers.read_bytes()))
        # Do not let SDL's dynamic dispatch table keep unregistered physical
        # driver code reachable or substitute an unmodified test library.
        dynamic = folder / "src/dynapi/SDL_dynapi.h"
        original = dynamic.read_bytes()
        require(digest(original) == LOCK["dynamicSha256"], "unreviewed SDL dynamic API")
        dynamic.write_bytes(original.replace(b"#define SDL_DYNAMIC_API 1",
            b"#define SDL_DYNAMIC_API 0 // Altered for TeleOS virtual tests. Static API only."))


def native_target():
    arch = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(
        platform.machine().lower())
    target = next((row for row in MATRIX["targets"]
                   if row["platform"] == sys.platform and row["arch"] == arch), None)
    require(target is not None, "need native Windows, Linux or macOS on x64 or arm64")
    return target


def run(*args, cwd):
    subprocess.run(args, check=True, cwd=cwd, stdout=sys.stderr, timeout=900)


def build(target, mode, data, work, out):
    source = work / "source"
    source.mkdir()
    inputs = {}
    for name in INPUTS:
        code = read(ROOT / name, 256 * 1024)
        inputs[name] = digest(code)
        if name.startswith("native/"):
            (source / Path(name).name).write_bytes(code)
    extract(data, source / "sdl", mode)
    args = ["cmake", "-S", "source", "-B", "build", "-DCMAKE_BUILD_TYPE=Release", "-DMODE=" + mode]
    if sys.platform == "win32":
        args.extend(["-A", "ARM64" if target["arch"] == "arm64" else "x64"])
    if sys.platform == "darwin":
        args.append("-DCMAKE_OSX_ARCHITECTURES=" + ("x86_64" if target["arch"] == "x64" else "arm64"))
    run(*args, cwd=work)
    run("cmake", "--build", "build", "--target", "teleos-pad", "--config", "Release",
        "--parallel", "4", cwd=work)
    exe = "teleos-pad.exe" if sys.platform == "win32" else "teleos-pad"
    binary = read(work / "build/bin/Release" / exe, 32 * 1024**2)
    require(machine(binary[:65536], sys.platform) == MACHINES[sys.platform][1][target["arch"]],
            "wrong helper architecture")
    manifest = {"format": 1, "mode": mode, "target": target["id"], "sdl": LOCK["version"],
                "sources": inputs, "binary": digest(binary), "license": LOCK["licenseSha256"]}
    encoded = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    files = {"helper.json": encoded, "LICENSE.txt": (source / "sdl/LICENSE.txt").read_bytes(), exe: binary}
    label = digest(encoded)
    dest = out / ("pads-" + label)
    require(dest.resolve() == dest, "linked output")
    if dest.exists():
        require(dest.is_dir() and {p.name for p in dest.iterdir()} == set(files)
                and all(read(dest / name, len(value)) == value for name, value in files.items()),
                "different output exists, preserved")
    else:
        ready = work / "ready"
        ready.mkdir()
        for name, value in files.items():
            (ready / name).write_bytes(value)
        (ready / exe).chmod(0o755)
        ready.rename(dest)
    return label


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["virtual", "devices"])
    args = parser.parse_args()
    target = native_target()
    cache = directory(directory(ROOT, ".local"), "cache")
    archive = cache / LOCK["url"].split("/")[-1]
    require(archive.exists(), "place the pinned SDL archive in .local/cache first")
    data = read(archive, LOCK["bytes"])
    output = directory(ROOT, "out")
    with tempfile.TemporaryDirectory(dir=output, prefix=".pads-") as work:
        print(build(target, args.mode, data, Path(work), output))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
