"""Disposable desktop validation inputs, separate from every player install."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import urlsplit
from urllib.request import urlopen

from archives import MATRIX, ROOT, verify as verify_runtime
from official import SOURCE, REVISION, inputs, prepare, write_inputs
from contract.safety import check, checked_files, export_directory, real_directory, regular_file

ORBIT = "1f51965fb5d97087d9d452856e521495ab0644ad477698717b6a0dd8893393c9"


def orbit(project):
    raw = regular_file(project / "reference/mac/orbit.json", 65536)
    check(sha256(raw).hexdigest() == ORBIT, "review the Orbit pin")
    doc = json.loads(raw)
    check(doc["source"] == "https://github.com/" + SOURCE and doc["revision"] == REVISION,
          "unexpected public source")
    # This shop only exercises the explicit --orbit path. Never use a player
    # library or retrieve executable test content from a live shop.
    source = checked_files(project / "tests/fixtures/orbit", doc["files"])
    dest = project / ".local/inputs/orbit"
    export_directory(project / ".local")
    if not os.path.lexists(dest.parent):
        dest.parent.mkdir(mode=0o700)
    export_directory(dest.parent)
    if not os.path.lexists(dest):
        with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
            work = Path(tmp) / "verified"
            work.mkdir(mode=0o700)
            write_inputs(work, doc["files"], source)
            checked_files(work, doc["files"])
            check(not os.path.lexists(dest), "preserve existing staging")
            work.rename(dest)
    checked_files(dest, doc["files"])


def sdl(project, network):
    lock = json.loads(regular_file(project / "reference/sdl.json", 65536))
    url = lock["url"]
    prefix = "https://github.com/libsdl-org/SDL/releases/download/release-"
    check(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", lock["version"]) and
          url == prefix + lock["version"] + "/SDL3-" + lock["version"] + ".tar.gz" and
          0 < lock["bytes"] < 32 * 1024**2, "unexpected SDL input")
    cache = project / ".local/cache"
    real_directory(cache)
    check(not os.path.lexists(cache / ".git"), "unexpected cache repository")
    path = cache / url.split("/")[-1]

    def verified(data):
        check(len(data) == lock["bytes"] and sha256(data).hexdigest() == lock["sha256"], "wrong SDL digest")

    if not os.path.lexists(path):
        check(network, "supply the locked SDL tarball")
        with urlopen(url, timeout=60) as response:
            dest = urlsplit(response.geturl())
            check(dest.scheme == "https" and dest.hostname in
                  ("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"),
                  "unexpected release host")
            data = response.read(lock["bytes"] + 1)
            verified(data)
        with path.open("xb") as out:
            out.write(data)
    verified(regular_file(path, lock["bytes"]))


def stage(network):
    # Only fixed labels go into hosted logs, even if a fetch fails mid-stream.
    print("Checking official cartridges and Home theme", flush=True)
    doc = inputs()
    # Always verify the files players get, without downloading a second game copy.
    prepare(ROOT, doc)
    print("Checking Orbit inputs", flush=True)
    orbit(ROOT)
    print("Checking SDL source", flush=True)
    sdl(ROOT, network)


def preview(target, execute):
    """Build and run the verified unsigned archive without installing or uploading it."""
    name = "electron-v{}-{}-{}.zip".format(MATRIX["electron"], target["platform"], target["arch"])
    cache = ROOT / ".local/cache/electron"
    real_directory(cache)
    check(not os.path.lexists(cache / ".git"), "unexpected cache repository")
    matches = list(cache.glob("*/" + name))
    check(len(matches) == 1 and matches[0].resolve() == matches[0], "expected the tested Electron archive")
    with matches[0].open("rb") as stream:
        verify_runtime(target, stream)
    output = execute([sys.executable, "-I", "tools/portable.py", target["id"],
                      "--directory", str(matches[0].parent)])
    prefix = "TeleOS-Universal-" + target["id"]
    name = re.findall(r"^Unsigned development preview dist/(" + re.escape(prefix) +
                      r"-[0-9a-f]{16}\.(?:zip|tar\.gz))$", output, re.M)
    digest = re.findall(r"^Archive SHA-256 ([0-9a-f]{64})$", output, re.M)
    index = re.findall(r"^Inventory SHA-256 ([0-9a-f]{64})$", output, re.M)
    check(len(name) == len(digest) == len(index) == 1, "missing archive receipts")
    archive = ROOT / "dist" / name[0]
    from portable import file_digest
    check(archive.resolve() == archive and file_digest(archive) == digest[0], "changed archive")
    # portable.py has just checked all members, names, modes and allowed framework links.
    # Never use this path to unpack downloads or community attachments.
    with tempfile.TemporaryDirectory(dir=ROOT / ".local/tmp") as temp:
        execute(["tar", "-xf", str(archive), "-C", temp])
        return execute([sys.executable, "-I", "tools/check_preview.py", str(Path(temp) / prefix),
                        index[0], "--smoke"])
