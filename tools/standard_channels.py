"""Prepare the checkout's channel helper without installing a toolchain."""
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from native_helper import ROOT, check, compile_helper, native_target, read


def toolchain(target):
    """Avoid searching the checkout, npm bin directories or a player's PATH."""
    if target["platform"] == "linux":
        cc = Path("/usr/bin/cc")
        if cc.is_file() and cc.resolve().parent == cc.parent and os.access(cc, os.X_OK):
            return cc, {"PATH": "/usr/bin:/bin", "LC_ALL": "C"}
    if target["platform"] != "win32":
        return None

    # Only use a configured MSVC developer prompt and its installed SDK.
    arch = target["arch"]
    if os.environ.get("VSCMD_ARG_TGT_ARCH", "").lower() != arch:
        return None
    base = os.environ.get("VCToolsInstallDir")
    system = os.environ.get("SystemRoot")
    if not base or not system:
        return None
    roots = [Path(value).resolve() for name in ("ProgramFiles", "ProgramFiles(x86)")
             if (value := os.environ.get(name)) and Path(value).is_absolute()]
    trusted = [root / name for root in roots for name in ("Microsoft Visual Studio", "Windows Kits")]
    def installed(folder):
        return folder.is_absolute() and folder.is_dir() and any(
            folder.resolve().is_relative_to(parent) for parent in trusted)
    # An ARM64 machine can host an x64 MSVC compiler targeting ARM64.
    host = os.environ.get("VSCMD_ARG_HOST_ARCH", "").lower()
    if host not in ("x64", "arm64", "x86"):
        return None
    folder = Path(base) / "bin" / ("Host" + host) / arch
    compiler = folder / "cl.exe"
    if not installed(folder) or not compiler.is_file() or compiler.resolve().parent != folder.resolve():
        return None
    env = {"SystemRoot": system, "PATH": str(folder) + os.pathsep + str(Path(system) / "System32")}
    for key in ("INCLUDE", "LIB"):
        locations = [Path(item) for item in os.environ.get(key, "").split(os.pathsep) if item]
        locations = [str(item) for item in locations if installed(item)]
        if not locations:
            return None
        env[key] = os.pathsep.join(locations)
    return compiler, env


def standard_build(target):
    # Never look for a previous build by name, age or prefix. Generate the
    # identity from current source and compiler output before using a copy.
    if not target or target["support"] != "primary" or target != native_target():
        return None
    tools = toolchain(target)
    if tools:
        try:
            return compile_helper("channel", toolchain=tools)
        except (subprocess.SubprocessError, FileNotFoundError):
            # A compiler may be installed without headers or a linker.
            return None


def checkout():
    target = native_target()
    check(target and target["support"] == "primary" and len(sys.argv) == 1)
    build = standard_build(target)
    if build:
        return {"target": target["id"], "channel": build}
    # A source checkout already requires Python. The substitute cannot
    # create a marker or move a folder. Never put Python in an archive.
    script = read(ROOT / "native" / "read_channels.py", 16384)
    return {"target": target["id"], "interpreter": str(Path(sys.executable).resolve()),
            "source": sha256(script).hexdigest()}


if __name__ == "__main__":
    try:
        print(json.dumps(checkout()))
    except (OSError, ValueError) as error:
        sys.exit(str(error))
