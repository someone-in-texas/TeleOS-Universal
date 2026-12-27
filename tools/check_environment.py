"""Native process and volume checks for a disposable desktop run."""
import ctypes
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile

from archives import MACHINES, machine


def require(value):
    if not value:
        raise ValueError("unsupported test environment")


def arch(value):
    cpu = {"amd64": "x64", "x86_64": "x64", "x64": "x64",
           "arm64": "arm64", "aarch64": "arm64"}.get(value.lower())
    require(cpu)
    return cpu


def windows_cpu():
    # platform.machine() alone can describe a translated process.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    process, native = ctypes.c_ushort(), ctypes.c_ushort()
    fn = kernel.IsWow64Process2
    fn.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ushort), ctypes.POINTER(ctypes.c_ushort)]
    require(fn(ctypes.c_void_p(-1), ctypes.byref(process), ctypes.byref(native)))
    values = {0x8664: "x64", 0xaa64: "arm64"}
    require(native.value in values and (process.value or native.value) in values)
    return values[native.value], values[process.value or native.value]


def native_process():
    require(sys.maxsize > 2**32 and sys.version_info >= (3, 9))
    if sys.platform == "win32":
        return windows_cpu()
    value = arch(platform.machine())
    if sys.platform == "linux":
        with open("/proc/self/exe", "rb") as stream:
            require(machine(stream.read(65536), "linux") == MACHINES["linux"][1][value])
    if sys.platform == "darwin":
        translated = subprocess.check_output(
            ["/usr/sbin/sysctl", "-in", "sysctl.proc_translated"], timeout=5).strip()
        require(translated in (b"0", b""))
    return value, value


def windows_volume(folder):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    mount, label = ctypes.create_unicode_buffer(32768), ctypes.create_unicode_buffer(64)
    flags = ctypes.c_uint32()
    require(kernel.GetVolumePathNameW(str(Path(folder).resolve(strict=True)), mount, len(mount)))
    require(kernel.GetVolumeInformationW(mount, None, 0, None, None, ctypes.byref(flags), label, len(label)))
    return label.value.upper(), bool(flags.value & 0x40000)


def volumes(paths, probe=windows_volume):
    # NTFS with FILE_NAMED_STREAMS. A successful write on another volume
    # cannot attest marker semantics on the actual profile or fixture path.
    return all([probe(folder) == ("NTFS", True) for folder in paths])


def writable_ntfs():
    for key in ("RUNNER_TEMP", "LOCALAPPDATA", "USERPROFILE", "SystemDrive"):
        value = os.environ.get(key)
        if not value:
            continue
        try:
            path = Path(value + "\\" if key == "SystemDrive" else value).resolve(strict=True)
            if path.is_dir() and volumes([path]):
                with tempfile.TemporaryDirectory(dir=path):
                    return path
        except (ValueError, OSError):
            continue
    raise ValueError("NTFS scratch unavailable")


def kernel_version(release):
    # Debian can add +deb13 before the normal flavor suffix. Never record
    # flavor, distribution packaging or a locally chosen build label.
    version = re.split(r"[-+]", release, maxsplit=1)[0]
    require(re.fullmatch(r"[0-9]{1,6}(\.[0-9]{1,6}){1,3}", version))
    return version


def linux_image(cpu, release):
    require(cpu in ("x64", "arm64") and release.get("ID") == "ubuntu")
    version = release.get("VERSION_ID")
    require(version in ("22.04", "24.04"))
    return "ubuntu-" + version + ("-arm" if cpu == "arm64" else "")


def environment(target, run, hosted):
    require(sys.platform == target["platform"])
    require(sys.platform == "win32" or os.geteuid() != 0)
    cpu, python = native_process()
    require(cpu == python == target["arch"])
    require(not any(os.environ.get(key) for key in (
        "ELECTRON_DISABLE_SANDBOX", "ELECTRON_RUN_AS_NODE", "ELECTRON_OVERRIDE_DIST_PATH", "NODE_OPTIONS")))
    node = json.loads(run(["node", "-e",
        "console.log(JSON.stringify([process.platform,process.arch,require('node:os').machine(),process.versions.node]))"]))
    require(len(node) == 4 and node[0] == sys.platform and arch(node[1]) == arch(node[2]) == cpu
            and re.fullmatch(r"24\.[0-9]+\.[0-9]+", node[3]))
    if sys.platform == "win32":
        version = platform.version()
        backend = "windows"
    elif sys.platform == "darwin":
        version = platform.mac_ver()[0]
        backend = "macos"
    else:
        version = kernel_version(platform.release())
        require(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))
        backend = "xvfb" if hosted else "wayland" if os.environ.get("WAYLAND_DISPLAY") else "x11"
    if hosted:
        require(os.environ.get("GITHUB_ACTIONS") == "true" and arch(os.environ.get("RUNNER_ARCH", "")) == cpu)
        require(sys.platform != "linux" or os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"))
        require(sys.platform in ("linux", "win32"))
    processes = {"python": {"version": platform.python_version(), "arch": python},
                 "node": {"version": node[3], "arch": cpu}, "electron": None, "helper": None, "app": None}
    require(re.fullmatch(r"[0-9]{1,6}(\.[0-9]{1,6}){1,3}", version))
    facts = {"machine": cpu, "backend": backend, "processes": processes,
             "os": {"family": target["id"].split("-")[0], "version": version}}
    if hosted and sys.platform == "linux":
        facts["image"] = linux_image(cpu, platform.freedesktop_os_release())
    return facts
