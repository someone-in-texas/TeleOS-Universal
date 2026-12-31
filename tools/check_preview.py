"""Verify an extracted preview against the inventory hash from a trusted build."""
import argparse
import json
import os
from pathlib import Path
import platform
import re
import stat
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import MATRIX, ROOT
from portable import file_digest
from preview_layout import INDEX, NAMES, check, digest, framework_link, player_files


def regular(file, size):
    info = file.lstat()
    check(stat.S_ISREG(info.st_mode) and file.resolve() == file and info.st_nlink == 1 and info.st_size == size)
    return info.st_mode


def verify(root, trusted):
    check(root.resolve() == root and root.is_dir(), "expected a direct preview folder")
    file = root / INDEX
    size = file.lstat().st_size
    check(0 < size <= 2 * 1024 ** 2)
    regular(file, size)
    data = file.read_bytes()
    check(digest(data) == trusted, "expected the inventory SHA-256 from the original build")
    index = json.loads(data)
    target = index["target"]
    check(index["format"] == 1 and target in MATRIX["targets"] and index["electron"] == MATRIX["electron"]
          and index["entry"] == NAMES[target["platform"]])
    members = index["members"]
    player_files(members)
    check({index["entry"], "LICENSE", "LICENSES.chromium.html", "resources/NOTICES.txt",
           "resources/app/LICENSE", "resources/app/NOTICE", "resources/app/package.json",
           "resources/teleos.sha256", "resources/build.json"}.issubset(members) and INDEX not in members)

    def visit(folder):
        for path in folder.iterdir():
            name = path.relative_to(root).as_posix()
            if name == INDEX:
                continue
            expected = members.pop(name, None)
            check(expected, "unexpected file in preview")
            kind = expected["kind"]
            if kind == "link":
                check(target["platform"] == "darwin" and path.is_symlink())
                link = os.readlink(path)
                check(link == expected["to"])
                framework_link(name, link)
                continue
            mode = path.lstat().st_mode
            check(path.resolve() == path and not mode & 0o7000)
            if kind == "directory":
                check(stat.S_ISDIR(mode))
                visit(path)
            else:
                mode = regular(path, expected["size"])
                if target["platform"] != "win32":
                    check(bool(mode & 0o100) == expected["executable"], "missing or unexpected executable mode")
                check(kind == "file" and file_digest(path) == expected["sha256"], "changed preview member")

    visit(root)
    check(not members, "incomplete preview")
    return target


def temporary_root():
    parent = ROOT
    for name in (".local", "tmp"):
        parent /= name
        parent.mkdir(exist_ok=True, mode=0o700)
        marker = parent / ".git"
        check(parent.resolve() == parent and not marker.exists() and not marker.is_symlink())
    return parent


# Only report known stage names. Raw process output can include local paths,
# guest messages or terminal control characters.
GRAPHICS_WARNING = b"Graphics process exited unexpectedly during a desktop check."
CHECKS = {
    "Preview startup", "Preview profile", "Preview window",
    "Home", "Home layout", "Notifications and captures", "Settings", "Keyboard shortcuts",
    "Menu music and shops", "Game launch", "Display recovery", "Game capture", "Developer Log",
    "Gallery", "Resume game",
    "Home, game and Gallery", "Input reports", "Wireless profiles", "Virtual controllers",
    "Guest controller hint", "Guest controller and rumble", "Guest controller Home",
    "Example installs", "Local games", "Play Stats", "Shop management", "Shop import",
    "Shop audio", "Shop navigation", "Shop links", "Shop refresh", "Shop install",
    "Shop offline launch", "Shop game close", "Update checks",
    "Catalog", "Repositories", "Public shops", "Shutdown", "Shutdown game", "Shutdown prompt",
    "Shutdown request", "Shutdown close", "Shutdown verified",
}


def preview_command(program, args, folder, env, timeout, *, required):
    command = [str(program), *args]
    options = dict(cwd=folder, stdin=subprocess.DEVNULL, timeout=timeout, check=required)
    if sys.platform != "win32":
        return subprocess.run(command, env=env, stdout=subprocess.PIPE,
                              stderr=None if required else subprocess.PIPE, **options)
    # Win32 GUI apps can attach to the parent's console. Give both launches
    # private file handles instead, independent of console and pipe lifetime.
    # Preserve partial output on a deadline for the same stage allowlist.
    with tempfile.TemporaryFile(dir=folder) as output, tempfile.TemporaryFile(dir=folder) as errors:
        def collect(stream):
            stream.seek(0)
            data = stream.read(2**20 + 1)
            check(len(data) <= 2**20, "excessive preview output")
            return data

        try:
            result = subprocess.run(command, env=dict(env, ELECTRON_NO_ATTACH_CONSOLE="1"),
                                    stdout=output, stderr=errors, **options)
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError) as error:
            error.output = collect(output)
            error.stderr = collect(errors)
            raise
        result.stdout = collect(output)
        result.stderr = collect(errors)
        return result


def console_output(program, folder, env, *, boot_guest=False):
    try:
        # Keep the desktop limit intact. The offline x86-64 Boot guest
        # may be running under full-system CPU emulation.
        result = preview_command(program, ["--smoke"], folder, env, 1080 if boot_guest else 90, required=True)
        output = result.stdout
        if GRAPHICS_WARNING in output.splitlines() or GRAPHICS_WARNING in (result.stderr or b"").splitlines():
            print(GRAPHICS_WARNING.decode("ascii"), file=sys.stderr)
        return output
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError) as error:
        if isinstance(error, subprocess.TimeoutExpired):
            message = f"Console smoke test timed out after {error.timeout} seconds."
        else:
            message = f"Console smoke test exited with status {error.returncode}."
        lines = (error.stdout or b"").splitlines()
        if GRAPHICS_WARNING in lines or GRAPHICS_WARNING in (error.stderr or b"").splitlines():
            message += " " + GRAPHICS_WARNING.decode("ascii")
        for line in reversed(lines):
            match = re.fullmatch(rb"Console check \+([0-9]{1,4}\.[0-9])s  ([A-Za-z, ]{1,40})", line)
            if match and match[2].decode("ascii") in CHECKS:
                message += f" {match[2].decode('ascii')} started at +{match[1].decode('ascii')}s."
                break
        raise ValueError(message) from None


def check_refusal(refused, folder, session):
    check(refused.returncode == 64, "unexpected preview badge exit status")
    check(b"Marked " not in refused.stdout and
          not list(folder.rglob("TeleOS Universal Preview/console-v1")),
          "unexpected preview badge write")
    check(b"Could not remove the temporary command profile" not in refused.stderr and
          list(folder.glob("universal-*")) == [session.parent] and session.is_dir(),
          "unexpected temporary profile from the badge command")


def smoke(root, target, *, mac_app=False, boot_guest=False):
    if boot_guest:
        check(target["id"] == "linux-x64" and sys.platform == "linux" and not mac_app,
              "Boot guest checks require a Linux x64 preview inside a Linux guest")
        print("Boot guest package check, 1080 s limit, no desktop release credit", flush=True)
    arch = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(platform.machine().lower())
    check(target["platform"] == sys.platform and target["arch"] == arch and sys.maxsize > 2 ** 32,
          "use a native desktop and matching CPU for the smoke test")
    if mac_app:
        from mac_layout import TITLE
        check(sys.platform == "darwin" and root.name == TITLE + ".app")
        entry = "Contents/MacOS/" + TITLE
    else:
        entry = NAMES[sys.platform]
    keep = ("PATH", "SystemRoot", "WINDIR", "COMSPEC", "LANG", "LC_ALL", "DISPLAY", "WAYLAND_DISPLAY",
            "XDG_RUNTIME_DIR", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP")
    home = ("HOME", "CFFIXED_USER_HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TMPDIR", "TEMP", "TMP",
            "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME")
    with tempfile.TemporaryDirectory(dir=temporary_root(), prefix="preview-") as folder:
        env = {key: os.environ[key] for key in keep if key in os.environ}
        env.update({key: folder for key in home}, TELEOS_PREVIEW_CHECK="1")
        if boot_guest:
            env["TELEOS_BOOT_GUEST_TEST"] = "1"
        output = console_output(root / entry, folder, env, boot_guest=boot_guest)
        tag = b"TELEOS_CONSOLE "
        reports = [json.loads(line[len(tag):]) for line in output.splitlines() if line.startswith(tag)]
        check(len(reports) == 1, "missing console result")
        report = reports[0]
        if boot_guest:
            check(report.get("sourceReview") is True and report.get("channelMarkers") is True,
                  "missing managed shop source review in the Boot guest")
        check(report["target"] == target["id"] and report["id"] in ("example.bench", "teleos.comet-run") and
              all(report[name] is True for name in ("temporaryRoot", "isolated", "home", "layout", "resume",
                                                    "profiles", "localShop", "localReview", "compatibility", "shutdown")))
        sessions = list(Path(folder).glob("universal-*/console-v1"))
        check(len(sessions) == 1 and not (sessions[0] / "running").exists() and
              not list(Path(folder).rglob("TeleOS Universal Preview/console-v1")), "unexpected profile after exit")
        resources = root / ("Contents/Resources" if mac_app else "resources")
        build = resources / "build.json"
        check(0 < build.stat().st_size <= 2**21)
        metadata = json.loads(build.read_bytes())
        if "services" in metadata:
            services = metadata["services"]
            check(isinstance(services, dict) and services and set(services) <= {"channel", "power"} and
                  report.get("channelMarkers") is ("channel" in services) and report.get("nativePower") == "off",
                  "unexpected desktop helper test result")
        controller = metadata.get("controller")
        if controller is not None:
            check(isinstance(controller, dict) and controller.get("mode") in ("virtual", "devices"))
            virtual = controller["mode"] == "virtual"
            switches = 2 if virtual and report["id"] == "teleos.comet-run" else 0
            check(report.get("virtualControllers") is virtual and report.get("usbReports") is virtual and
                  type(report.get("switchReaders")) is int and report["switchReaders"] == switches and
                  report.get("switchProfiles") is bool(switches),
                  "unexpected controller test result")
        if (resources / "app/src/console/mark-command.cjs").is_file():
            # The preview-check environment must refuse a permanent mark.
            # Check cleanup before the parent retires the disposable home.
            try:
                refused = preview_command(root / entry, ["--mark-unread", report["id"]], folder, env,
                                          30, required=False)
            except subprocess.TimeoutExpired:
                raise ValueError("Preview badge refusal timed out.") from None
            check_refusal(refused, Path(folder), sessions[0])
        print("TELEOS_CONSOLE", json.dumps(report, sort_keys=True))
    check(not os.path.lexists(folder), "unable to retire the test home")


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("folder", type=Path)
    parser.add_argument("inventory", help="SHA-256 printed as Inventory by tools/portable.py")
    run = parser.add_mutually_exclusive_group()
    run.add_argument("--smoke", action="store_true", help="launch this trusted build on the matching native desktop")
    run.add_argument("--boot-guest-smoke", action="store_true",
                     help="check the managed Linux x64 build in an isolated Boot test guest")
    options = parser.parse_args()
    check(re.fullmatch("[0-9a-f]{64}", options.inventory), "provide the full inventory SHA-256")
    root = options.folder.absolute()
    target = verify(root, options.inventory)
    print(target["id"], "verified extracted files against the supplied inventory digest", flush=True)
    if options.smoke or options.boot_guest_smoke:
        smoke(root, target, boot_guest=options.boot_guest_smoke)
        check(verify(root, options.inventory) == target)
        print(target["id"], "console check passed, package unchanged and temporary home removed")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
