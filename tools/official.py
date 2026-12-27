"""Verify the included game and Home media or stage an independent public comparison."""
import argparse
from contextlib import closing
import http.client
import os
from pathlib import Path
import sys
import tempfile
import time
from urllib.parse import quote

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from resources import (MAC_REVISION as REVISION, MAC_SOURCE as SOURCE,
                       PROJECT, VENDOR, home_files, verify)

try:
    verify()
except (ValueError, OSError, KeyError, TypeError):
    sys.exit("Verify the Universal contract lock and vendor directory first.")
sys.path.insert(0, str(VENDOR))
from contract import bundle
from contract.safety import check, export_directory, safe, sha
from cartridges import APPROVED, included, selection

FILE_LIMIT = 4 * 1024**2
TOTAL_LIMIT = 32 * 1024**2


def inputs():
    doc = bundle.profile("official")
    _, home = home_files()
    check(all(home.get(item["source"]) == item["sha256"] for item in doc["notices"]),
          "inconsistent shared notices")
    return doc


def package_files(doc):
    files = {item["source"] + "/" + name: digest for item in doc["resources"]
             for name, digest in item["files"].items()}
    files.update({item["source"]: item["sha256"] for item in doc["notices"]})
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


def prepare(project, doc, fetch=None):
    """Validate existing outputs before requesting any missing selection."""
    check(doc["id"] == "official", "expected the official selection")
    bundle_path = project / "out/official"
    inputs = project / ".local/inputs"
    parents = (project / "out", project / ".local", inputs)
    for parent in parents:
        if os.path.lexists(parent):
            export_directory(parent)
    if fetch is None:
        check(os.path.lexists(project / 'reference/mac/bundle'), 'missing selection in reference/mac/bundle')
        included(project)
        if not os.path.lexists(bundle_path):
            return 0
    if os.path.lexists(bundle_path):
        try:
            check(selection(project, "official").manifest["profile"] == "official", "different bundle")
        except (ValueError, OSError):
            raise ValueError("Preserve the existing out/official and review its contents.")
        return 0
    packages = package_files(doc)
    for parent in parents:
        parent.mkdir(mode=0o700, exist_ok=True)
        export_directory(parent)
    with tempfile.TemporaryDirectory(prefix="public-", dir=inputs) as scratch:
        raw = Path(scratch)
        roots = bundle.roots(["mac=" + str(raw)], project)
        data = fetch(packages)
        export_directory(raw)
        write_inputs(raw, packages, data)
        plan = bundle.plan(doc, {"mac": roots["mac"]})
        check(sha(plan.content) == APPROVED["official"], "unapproved bundle manifest")
        bundle.stage(plan, bundle_path)
    return len(packages)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--list", action="store_true", help="show the pinned public paths offline")
    action.add_argument("--check", action="store_true", help="verify Home, bundled games and any separate official export offline")
    action.add_argument("--download", action="store_true", help="stage the public Mac selection separately for comparison")
    args = parser.parse_args()
    doc = inputs()
    files = package_files(doc)
    print("https://github.com/" + SOURCE + "/tree/" + REVISION)
    print(len(files), "pinned files including notices")
    if args.list:
        for path in files:
            print(path)
        return
    count = prepare(PROJECT, doc, download if args.download else None)
    if count:
        prepare(PROJECT, doc)
        print("Downloaded and verified", count, "files")
    print("Ready to check with npm run console:smoke")


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
    except (OSError, http.client.HTTPException, RuntimeError, TypeError, KeyError):
        sys.exit("Check the public connection, input pins and local output folders.")
