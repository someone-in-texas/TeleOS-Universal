"""Pair a reviewed application with one locked Electron runtime per desktop."""
import argparse
import gzip
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import stat
import sys
import tarfile
import tempfile
from urllib.request import urlopen
from zipfile import BadZipFile, ZipInfo, ZipFile, ZIP_DEFLATED

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import ROOT, MATRIX, MAX_ZIP
from payload import build, home_options
from standard_channels import standard_build
from preview_layout import Layout, check, permissions
import preview_helpers
import preview_pads


def write_zip(stream, prefix, layout):
    with ZipFile(stream, "w") as archive:
        for name, item in sorted(layout.records.items()):
            folder = item["kind"] == "directory"
            check(item["kind"] in ("directory", "file"))
            entry = ZipInfo(prefix + name + ("/" if folder else ""))
            entry.create_system = 3
            entry.external_attr = ((stat.S_IFDIR if folder else stat.S_IFREG) | permissions(item)) << 16
            if folder:
                entry.external_attr |= 0x10
            archive.writestr(entry, layout.data.get(name, b""), ZIP_DEFLATED, compresslevel=6)


def write_tar(stream, prefix, layout):
    with gzip.GzipFile(filename="", mode="wb", fileobj=stream, compresslevel=6, mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.PAX_FORMAT) as archive:
            for name, item in sorted(layout.records.items()):
                entry = tarfile.TarInfo(prefix + name)
                entry.mode = permissions(item)
                if item["kind"] == "directory":
                    entry.type = tarfile.DIRTYPE
                elif item["kind"] == "link":
                    entry.type = tarfile.SYMTYPE
                    entry.linkname = item["to"]
                else:
                    entry.size = item["size"]
                archive.addfile(entry, BytesIO(layout.data[name]) if name in layout.data else None)


def compare_archive(file, prefix, layout):
    # Reopen the finished output before publishing. Do not follow links,
    # extract archive members or trust the copy of the index in the package.
    expected = {prefix + name: (item, layout.data.get(name)) for name, item in layout.records.items()}
    if layout.system == "win32":
        with ZipFile(file) as archive:
            for entry in archive.infolist():
                item, data = expected.pop(entry.filename.removesuffix("/"))
                check(entry.is_dir() == (item["kind"] == "directory"))
                check(stat.S_IMODE(entry.external_attr >> 16) == permissions(item))
                check(archive.read(entry) == (data or b""))
    else:
        with tarfile.open(file, "r|gz") as archive:
            for entry in archive:
                item, data = expected.pop(entry.name)
                check(entry.mode == permissions(item) and not (entry.uid or entry.gid or entry.mtime))
                if item["kind"] == "directory":
                    check(entry.isdir())
                elif item["kind"] == "link":
                    check(entry.issym() and entry.linkname == item["to"])
                else:
                    check(entry.isreg() and archive.extractfile(entry).read() == data)
    check(not expected, "incomplete preview archive")


def file_digest(file):
    result = sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 ** 2), b""):
            result.update(chunk)
    return result.hexdigest()


def publish(layout, folder):
    folder.mkdir(mode=0o700, exist_ok=True)
    marker = folder / ".git"
    check(folder.resolve() == folder and not marker.exists() and not marker.is_symlink(),
          "expected a direct distribution directory")
    windows = layout.system == "win32"
    label = "TeleOS-Universal-" + layout.target["id"]
    prefix = label + "/"
    with tempfile.TemporaryDirectory(dir=folder, prefix=".preview-") as stage:
        file = Path(stage) / "archive"
        with file.open("xb") as stream:
            (write_zip if windows else write_tar)(stream, prefix, layout)
        compare_archive(file, prefix, layout)
        fingerprint = file_digest(file)
        dest = folder / (label + "-" + fingerprint[:16] + (".zip" if windows else ".tar.gz"))
        try:
            os.link(file, dest)
        except FileExistsError:
            check(dest.is_file() and dest.resolve() == dest and dest.stat().st_nlink == 1 and
                  dest.stat().st_size == file.stat().st_size and file_digest(dest) == fingerprint,
                  "existing distribution differs, preserved for review")
    return dest, fingerprint


def desktop_services(target, options):
    services = preview_helpers.requested(target, options)
    if options.no_channel_helper:
        check("channel" not in services, "choose one channel helper option")
    elif target["support"] == "primary" and "channel" not in services:
        key = standard_build(target)
        if key:
            services["channel"] = key, preview_helpers.selected(target, "channel", key)
        else:
            # Resource-only and cross builds remain possible without a
            # compiler. A portable runtime must never look up Python.
            print(target["id"], "preview omits package checks and managed installs.",
                  "Build natively with a compiler or supply --channel-helper ID.", file=sys.stderr)
    return services


def package(target, options):
    controller = preview_pads.requested(target, options)
    services = desktop_services(target, options)
    layout = Layout(target)
    version = MATRIX["electron"]
    name = f'electron-v{version}-{target["platform"]}-{target["arch"]}.zip'
    url = f"https://github.com/electron/electron/releases/download/v{version}/{name}"
    with (urlopen(url, timeout=90) if options.download else (options.directory / name).open("rb")) as source:
        layout.runtime(source.read(MAX_ZIP + 1))
    layout.application(build(target["id"], options.bundle, options.theme), controller=controller, services=services)
    index = layout.finish()
    output, digest = publish(layout, ROOT / "dist")
    print("Unsigned development preview", output.relative_to(ROOT).as_posix(), flush=True)
    print("Archive SHA-256", digest)
    print("Inventory SHA-256", index, flush=True)


def main():
    targets = {target["id"]: target for target in MATRIX["targets"]}
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("target", choices=["all", *targets])
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--directory", type=Path, help="folder of pinned Electron ZIPs")
    source.add_argument("--download", action="store_true", help="fetch each pinned runtime into memory")
    parser.add_argument("--bundle", help="approved resource staging label")
    home_options(parser)
    preview_pads.options(parser)
    preview_helpers.options(parser)
    parser.add_argument("--no-channel-helper", action="store_true",
                        help="omit managed installs and package checks for a minimal diagnostic build")
    args = parser.parse_args()
    for item in targets.values() if args.target == "all" else [targets[args.target]]:
        package(item, args)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, BadZipFile, tarfile.TarError, KeyError) as error:
        sys.exit(str(error))
