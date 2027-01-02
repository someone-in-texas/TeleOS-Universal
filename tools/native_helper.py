"""Build a source-bound helper for this desktop, without installing anything."""
import json
import os
from pathlib import Path
import platform
import plistlib
import subprocess
import sys
import tempfile
from hashlib import sha256

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import ROOT, MATRIX, MACHINES, machine


def check(ok):
    if not ok:
        raise ValueError("Check the local desktop helper sources, CPU and output folder")


def read(path, limit):
    check(path.resolve() == path and path.is_file() and path.stat().st_nlink == 1 and
          0 < path.stat().st_size <= limit)
    return path.read_bytes()


def build(kind, target, work, out, *, toolchain=None):
    file = {"channel": "channels.c", "power": "power.c", "bluetooth": "bluetooth.c"}[kind]
    exe = "teleos-" + kind + (".exe" if sys.platform == "win32" else "")
    source = read(ROOT / "native" / file, 65536)
    (work / file).write_bytes(source)
    if sys.platform == "win32":
        args = ["cl", "/nologo", "/std:c11", "/O2", "/W4", "/WX", "/MT", "/utf-8",
                file, "/Fe:" + exe, "/link", "/Brepro"]
        if kind == "power":
            args.append("PowrProf.lib")
        if kind == "bluetooth":
            args.append("Bthprops.lib")
    else:
        args = ["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", file, "-o", exe]
        if sys.platform == "darwin":
            args.extend(["-arch", "x86_64" if target["arch"] == "x64" else "arm64"])
            if kind == "power":
                args.extend(["-framework", "IOKit", "-framework", "CoreFoundation"])
            if kind == "bluetooth":
                info = {"CFBundleIdentifier": "org.teleos.universal.developer.bluetooth",
                        "CFBundleName": "TeleOS Universal Controller Helper",
                        "NSBluetoothAlwaysUsageDescription":
                            "Find controllers and manage connections to paired gamepads in TeleOS Universal."}
                (work / "Info.plist").write_bytes(plistlib.dumps(info))
                args[1:1] = ["-x", "objective-c", "-fobjc-arc"]
                args.extend(["-framework", "Foundation", "-framework", "GameController",
                             "-framework", "IOBluetooth", "-Wl,-sectcreate,__TEXT,__info_plist,Info.plist"])
        elif kind == "bluetooth":
            args.append("-ldl")
    if toolchain is not None:
        check(kind == "channel")
        compiler, environment = toolchain
        args[0] = str(compiler)
    else:
        environment = os.environ
    env = dict(environment, TMPDIR=str(work), TEMP=str(work), TMP=str(work),
               CLANG_MODULE_CACHE_PATH=str(work / "modules"))
    subprocess.run(args, check=True, cwd=work, stdin=subprocess.DEVNULL, stdout=sys.stderr,
                   timeout=10 if toolchain else 120, env=env)
    binary = read(work / exe, 2 * 1024**2)
    check(machine(binary[:65536], sys.platform) == MACHINES[sys.platform][1][target["arch"]])
    manifest = {"format": 1, "target": target["id"], "source": sha256(source).hexdigest(),
                "binary": sha256(binary).hexdigest()}
    encoded = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    label = sha256(encoded).hexdigest()
    dest = out / (kind + "-" + label)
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


def native_target():
    arch = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(
        platform.machine().lower())
    target = next((row for row in MATRIX["targets"] if row["platform"] == sys.platform and
                   row["arch"] == arch), None)
    return target


def compile_helper(kind, *, toolchain=None):
    target = native_target()
    check(target)
    out = ROOT / "out"
    out.mkdir(exist_ok=True)
    marker = out / ".git"
    check(out.resolve() == out and not marker.exists() and not marker.is_symlink())
    with tempfile.TemporaryDirectory(dir=out, prefix="." + kind + "-") as work:
        return build(kind, target, Path(work), out, toolchain=toolchain)


def main(kind):
    try:
        check(len(sys.argv) == 1)
        print(compile_helper(kind))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
