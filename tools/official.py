"""Prepare the pinned production selection and Home theme from public bytes."""
import argparse
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import time
from urllib.parse import quote

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from resources import PROJECT, VENDOR, verify

try:
    verify()
except (ValueError, OSError, KeyError, TypeError):
    sys.exit("Verify the Universal contract lock and vendor directory first.")
sys.path.insert(0, str(VENDOR))
from contract import bundle
from contract.safety import (check, checked_files, export_directory,
                             regular_file, safe, sha)
from cartridges import APPROVED, selection

SOURCE = "someone-in-texas/TeleOS-for-Mac"
REVISION = "fc3e814f16f52e65c06a2c87944fab8f150630aa"
HOME_PIN = "2677de26fa65e176a7952f7d01956d41a0d2a7b7e3219300d6d1ca91fed5e4ca"
FILE_LIMIT = 4 * 1024**2
TOTAL_LIMIT = 32 * 1024**2


def inputs():
    doc = bundle.profile("official")
    path = PROJECT / "reference/mac/home.json"
    raw = regular_file(path, 65536)
    check(sha(raw) == HOME_PIN, "review the Home media pin")
    theme = json.loads(raw)
    check(theme["revision"] == REVISION and theme["source"] == "https://github.com/" + SOURCE,
          "different public source")
    return doc, theme["files"]


def package_files(doc):
    files = {item["source"] + "/" + name: digest for item in doc["resources"]
             for name, digest in item["files"].items()}
    files.update({item["source"]: item["sha256"] for item in doc["notices"]})
    return files


def wanted(packages, theme):
    check(all(packages[name] == theme[name] for name in packages.keys() & theme.keys()),
          "inconsistent shared file")
    files = {**packages, **theme}
    bundle.collision_check(files)
    return dict(sorted(files.items()))


def receive(client, name, limit, until):
    # One fixed origin, anonymous HTTPS and no redirects or content transforms.
    path = "/" + SOURCE + "/" + REVISION + "/" + quote(safe(name))
    client.request("GET", path, headers={"Accept-Encoding": "identity"})
    with client.getresponse() as response:
        check(response.status == 200, "public input unavailable (HTTP %d)" % response.status)
        check(response.getheader("Content-Encoding", "identity") == "identity", "unexpected encoding")
        length = response.getheader("Content-Length")
        check(length is None or (length.isdecimal() and len(length) <= 10 and int(length) <= limit),
              "public input too large")
        data = bytearray()
        while True:
            check(time.monotonic() < until, "public input deadline exceeded")
            part = response.read1(min(65536, limit - len(data) + 1))
            if not part:
                break
            data.extend(part)
            check(len(data) <= limit, "public input too large")
        check(length is None or len(data) == int(length), "incomplete public input")
        return bytes(data)


def download(files):
    until = time.monotonic() + 300
    remaining = TOTAL_LIMIT
    contents = {}
    with closing(http.client.HTTPSConnection("raw.githubusercontent.com", timeout=15)) as client:
        for name, digest in files.items():
            check(time.monotonic() < until, "public input deadline exceeded")
            data = receive(client, name, min(FILE_LIMIT, remaining), until)
            check(sha(data) == digest, "public file differs from pin: " + name)
            remaining -= len(data)
            contents[name] = data
    return contents


def write_inputs(folder, names, data):
    for name in names:
        destination = folder / safe(name)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("xb") as stream:
            stream.write(data[name])


def prepare(project, doc, theme, fetch=None):
    """Validate existing outputs before requesting any missing selection."""
    check(doc["id"] == "official", "expected the official selection")
    bundle_path = project / "out/official"
    home = project / ".local/inputs/home"
    parents = (project / "out", project / ".local", home.parent)
    for parent in parents:
        if os.path.lexists(parent):
            export_directory(parent)
    packages = package_files(doc)
    if os.path.lexists(bundle_path):
        try:
            check(selection(project, "official").manifest["profile"] == "official", "different bundle")
        except (ValueError, OSError):
            raise ValueError("Preserve the existing out/official and review its contents.")
        packages = {}
    if os.path.lexists(home):
        try:
            checked_files(home, theme)
        except (ValueError, OSError):
            raise ValueError("Preserve the existing .local/inputs/home and review its contents.")
        theme = {}
    missing = wanted(packages, theme)
    if not missing:
        return 0
    check(fetch is not None, "missing selection, use --download to prepare it")
    for parent in parents:
        parent.mkdir(mode=0o700, exist_ok=True)
        export_directory(parent)
    with tempfile.TemporaryDirectory(prefix="public-", dir=home.parent) as scratch:
        raw, media = Path(scratch) / "raw", Path(scratch) / "home"
        if packages:
            raw.mkdir()
            roots = bundle.roots(["mac=" + str(raw)], project)
        data = fetch(missing)
        export_directory(Path(scratch))
        if theme:
            media.mkdir()
            write_inputs(media, theme, data)
            checked_files(media, theme)
        if packages:
            export_directory(raw)
            write_inputs(raw, packages, data)
            plan = bundle.plan(doc, {"mac": roots["mac"]})
            check(sha(plan.content) == APPROVED["official"], "unapproved bundle manifest")
            bundle.stage(plan, bundle_path)
        if theme:
            check(not os.path.lexists(home), "Home destination appeared during preparation")
            media.rename(home)
    return len(missing)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--list", action="store_true", help="show the pinned public paths offline")
    action.add_argument("--check", action="store_true", help="verify both prepared selections offline")
    action.add_argument("--download", action="store_true", help="fetch missing selections from the public Mac revision")
    args = parser.parse_args()
    doc, theme = inputs()
    files = wanted(package_files(doc), theme)
    print("https://github.com/" + SOURCE + "/tree/" + REVISION)
    print(len(files), "pinned files including notices")
    if args.list:
        for path in files:
            print(path)
        return
    count = prepare(PROJECT, doc, theme, download if args.download else None)
    if count:
        prepare(PROJECT, doc, theme)
        print("Downloaded and verified", count, "files")
    print("Ready to check with npm run console:smoke -- --bundle official --theme")


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
    except (OSError, http.client.HTTPException, RuntimeError, TypeError, KeyError):
        sys.exit("Check the public connection, input pins and local output folders.")
