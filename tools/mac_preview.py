"""Build and strictly verify a new ad hoc Universal development app on macOS."""
import argparse
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
from zipfile import BadZipFile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import MATRIX, ROOT, MAX_ZIP, MACHINES, machine
from check_preview import smoke, temporary_root
from mac_layout import TITLE, IDENTIFIER, FRAMEWORKS, HELPERS, TOOLS, app_layout
from payload import build
from portable import file_digest
import preview_helpers
import preview_pads
from preview_layout import MAC, Layout, check, permissions, digest

BASE = "Electron.app/"
FRAMEWORK = [MAC + name + ".framework" for name in FRAMEWORKS]
HELPER = [MAC + TITLE + " Helper" + role + ".app" for role in HELPERS]
BUNDLES = [*FRAMEWORK, *HELPER, "Electron.app"]
SIGN = [*(MAC + name for name in TOOLS), *BUNDLES]


def relative(name):
    check(name == "Electron.app" or name.startswith(BASE))
    return name[len(BASE):]


def populate(app, layout):
    """Use only prevalidated layout paths, with all framework aliases last."""
    order = {"directory": 0, "file": 1, "link": 2}
    for name in sorted(layout.records, key=lambda k: (order[layout.records[k]["kind"]], k)):
        row = layout.records[name]
        target = app / relative(name)
        if row["kind"] == "link":
            target.symlink_to(row["to"])
        else:
            if row["kind"] == "directory":
                target.mkdir(mode=0o755)
            else:
                with target.open("xb") as stream:
                    stream.write(layout.data[name])
            target.chmod(permissions(row))


def inspect(app, layout, signed):
    """Signing can modify Mach-O files and add CodeResources in known bundles."""
    expected = dict(layout.records)
    if signed:
        for name in BUNDLES:
            location = "/Versions/A/" if name in FRAMEWORK else "/Contents/"
            dest = name + location + "_CodeSignature"
            check(dest not in expected)
            expected[dest] = {"kind": "directory"}
            expected[dest + "/CodeResources"] = {"kind": "seal"}
    observed = {}

    def visit(path, name):
        row = expected.pop(name, None)
        check(row, "unexpected file in development app")
        kind = row["kind"]
        info = path.lstat()
        if kind == "link":
            check(stat.S_ISLNK(info.st_mode) and os.readlink(path) == row["to"])
            resolved = path.resolve(strict=True)
            check(app in resolved.parents)
            observed[name] = row["to"]
            return
        check(path.resolve() == path and not (info.st_mode & 0o7000))
        if kind == "directory":
            check(stat.S_ISDIR(info.st_mode))
            observed[name] = "directory"
            for child in path.iterdir():
                visit(child, name + "/" + child.name)
            return
        check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= 512 * 1024 ** 2)
        executable = bool(info.st_mode & 0o111)
        check(executable == row.get("executable", False))
        fingerprint = file_digest(path)
        if kind == "seal":
            check(info.st_size < 4 * 1024 ** 2)
        elif signed and executable:
            with path.open("rb") as stream:
                check(machine(stream.read(4096), "darwin") == MACHINES["darwin"][1][layout.target["arch"]])
        else:
            check(row["sha256"] == fingerprint and row["size"] == info.st_size, "changed resource in app")
        observed[name] = fingerprint

    visit(app, "Electron.app")
    check(not expected, "incomplete development app")
    return digest(json.dumps(observed, sort_keys=True).encode())


def codesign(scratch, *args):
    # Never select a certificate, request a timestamp or run a command
    # from the archive. The only signing identity here is ad hoc.
    env = {"PATH": "/usr/bin:/bin", "HOME": str(scratch), "CFFIXED_USER_HOME": str(scratch),
           "TMPDIR": str(scratch), "LC_ALL": "C"}
    result = subprocess.run(["/usr/bin/codesign", *args], cwd=scratch, env=env, timeout=60,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    check(result.returncode == 0, result.stdout.decode(errors="replace").strip() or "codesign failed")
    return result.stdout


def verify(scratch, app, layout):
    fingerprint = inspect(app, layout, True)
    for name in SIGN:
        path = app / relative(name)
        codesign(scratch, "--verify", "--strict", "--all-architectures", path)
        attributes = codesign(scratch, "--display", "--verbose=4", path).splitlines()
        check(b"Signature=adhoc" in attributes)
        if path == app:
            check(("Identifier=" + IDENTIFIER).encode() in attributes)
    codesign(scratch, "--verify", "--strict", "--deep", "--all-architectures", app)
    return fingerprint


def package(target, options):
    controller = preview_pads.requested(target, options)
    services = preview_helpers.requested(target, options)
    check(sys.platform == "darwin" and target["platform"] == "darwin", "use a Mac for this development check")
    name = f'electron-v{MATRIX["electron"]}-darwin-{target["arch"]}.zip'
    source = Layout(target)
    with (options.directory / name).open("rb") as archive:
        source.runtime(archive.read(MAX_ZIP + 1))
    source.application(build(target["id"], options.bundle, options.theme), controller=controller, services=services)
    source.finish()
    layout = app_layout(source)
    base = ROOT / "dist"
    base.mkdir(mode=0o700, exist_ok=True)
    check(base.resolve() == base and not os.path.lexists(base / ".git"), "use a direct distribution directory")
    # No option accepts an existing app. All work, including the signing
    # tool's scratch home, stays in new private directories.
    stage = Path(tempfile.mkdtemp(dir=base, prefix=target["id"] + "-local-"))
    try:
        app = stage / (TITLE + ".app")
        populate(app, layout)
        inspect(app, layout, False)
        with tempfile.TemporaryDirectory(dir=temporary_root(), prefix="signature-") as scratch:
            for name in SIGN:
                codesign(scratch, "--force", "--sign", "-", "--timestamp=none", app / relative(name))
            fingerprint = verify(scratch, app, layout)
            print(target["id"], "local ad hoc signature and nested code verified", flush=True)
            if options.smoke:
                smoke(app, target, mac_app=True)
                check(verify(scratch, app, layout) == fingerprint, "app changed while running")
                print(target["id"], "console check passed, bundle unchanged and temporary home removed")
        print("Local development only", app.relative_to(ROOT).as_posix())
        print("App inventory SHA-256", fingerprint)
    except BaseException:
        shutil.rmtree(stage)
        raise


def main():
    targets = {t["id"]: t for t in MATRIX["targets"] if t["platform"] == "darwin"}
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("target", choices=targets)
    parser.add_argument("--directory", type=Path, required=True, help="folder containing the locked Electron ZIP")
    parser.add_argument("--bundle", help="approved resource staging label")
    parser.add_argument("--theme", action="store_true", help="include the reviewed Home export")
    preview_pads.options(parser)
    preview_helpers.options(parser)
    parser.add_argument("--smoke", action="store_true", help="hidden launch on a matching native Mac")
    options = parser.parse_args()
    package(targets[options.target], options)


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, TypeError, ValueError, BadZipFile, subprocess.SubprocessError) as error:
        sys.exit(str(error))
