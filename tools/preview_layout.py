"""Build the file inventory for a standalone, unsigned development preview."""
from hashlib import sha256
from io import BytesIO
import json
import re
import stat
import unicodedata
from zipfile import ZipFile

from archives import MACHINES, MATRIX, ROOT, verify

INDEX = "teleos-preview.json"
DEFAULT = "Settings/Contributor.conf"
MAC = "Electron.app/Contents/Frameworks/"
NAMES = {"win32": "TeleOS-Universal.exe", "linux": "TeleOS-Universal", "darwin": "TeleOS-Universal.command"}
LIMIT = 512 * 1024 ** 2
# Keep the upstream bundle intact. This launcher uses only shell builtins
# and does not look up Electron on PATH or forward arbitrary switches.
COMMAND = b"""#!/bin/sh
set -eu
unset CDPATH
case "$0" in
  */*) cd -P -- "${0%/*}" ;;
  *) exit 64 ;;
esac
case "${1-}" in
  --smoke) [ "$#" -eq 1 ] || exit 64 ;;
  --mark-unread)
    [ "$#" -eq 2 ] && [ "${#2}" -le 120 ] || exit 64
    case "$2" in ''|[!a-z]*|*[!a-z0-9.-]*) exit 64 ;; esac ;;
  *)
    seen=" "
    for flag do
      case "$flag" in --gamepads|--managed-installs|--battery) ;; *) exit 64 ;; esac
      case "$seen" in *" $flag "*) exit 64 ;; esac
      seen="$seen$flag "
    done ;;
esac
exec "$PWD/Electron.app/Contents/MacOS/Electron" "$PWD/resources/app" "$@"
"""


def digest(data):
    return sha256(data).hexdigest()


def check(value, message="unexpected preview layout"):
    if not value:
        raise ValueError(message)


def safe(name):
    for part in name.split("/"):
        check(part and part.strip() == part and not part.startswith((".", "~")) and not part.endswith(".")
              and not re.search(r'[\\<>:"|?*\x00-\x1f\x7f]', part)
              and not re.fullmatch(r"(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\..*)?", part, re.I)
              and not any(unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") for c in part)
              and len(part.encode()) <= 240, "invalid preview file name")
    return name


def framework_link(name, link):
    """Only the framework's version and top-level aliases can be links."""
    check(name.startswith(MAC))
    framework, _, tail = name[len(MAC):].partition("/")
    stem = framework.removesuffix(".framework")
    check(stem != framework and stem in ("Electron Framework", "ReactiveObjC", "Squirrel", "Mantle"))
    if tail == "Versions/Current":
        check(link == "A")
        return MAC + framework + "/Versions/A"
    check(tail in (stem, "Resources", "Helpers", "Libraries") and link == "Versions/Current/" + tail)
    return MAC + framework + "/Versions/A/" + tail


def player_files(records):
    settings = {name for name in records if name.split("/")[0].casefold() == "settings"}
    check(settings == {"Settings", DEFAULT} and records["Settings"] == {"kind": "directory"}
          and records[DEFAULT] == {"kind": "file", "size": 2, "sha256": digest(b"0\n"), "executable": False}
          and all(records.get(key, {}).get("kind") == "file" for key in ("AGENTS.md", "GAME-TESTING.md")),
          "expected player defaults")
    for name in records:
        check(not {"contributor.local.conf", "website.local.conf"}.intersection(name.casefold().split("/")),
              "unexpected local setting")


class Layout:
    def __init__(self, target):
        self.target = target
        self.system = target["platform"]
        self.records = {}
        self.data = {}
        self.names = {}
        self.members = set()

    def add(self, name, data=None, executable=False, link=None):
        safe(name)
        check(name not in self.members and not (link and data is not None))
        if name in self.records:
            check(data is None and link is None)
        self.members.add(name)
        parts = name.split("/")
        for index in range(1, len(parts) + 1):
            prefix = "/".join(parts[:index])
            check(self.names.setdefault(unicodedata.normalize("NFC", prefix.casefold()), prefix) == prefix)
            check(self.records.setdefault(prefix, {"kind": "directory"}) == {"kind": "directory"})
        if link is not None:
            check(self.system == "darwin")
            framework_link(name, link)
            self.records[name] = {"kind": "link", "to": link}
        elif data is not None:
            check(isinstance(data, bytes) and data)
            self.records[name] = {"kind": "file", "size": len(data), "sha256": digest(data),
                                  "executable": executable}
            self.data[name] = data

    def runtime(self, data):
        # Inspect the exact locked bytes first. Never extract a downloaded path.
        verify(self.target, BytesIO(data))
        system = self.system
        binary = MACHINES[system][0]
        with ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            check(len(entries) <= 4096 and sum(entry.file_size for entry in entries) <= LIMIT)
            check(archive.read("version") == MATRIX["electron"].encode(), "wrong Electron version")
            if system != "darwin":
                check(archive.namelist().count("resources/default_app.asar") == 1)
            for entry in entries:
                mode = entry.external_attr >> 16
                name = entry.filename
                check(entry.orig_filename == name and not entry.flag_bits & 1 and not mode & 0o7000)
                if entry.is_dir():
                    check(stat.S_ISDIR(mode) and not entry.file_size)
                    self.add(name[:-1])
                elif stat.S_ISLNK(mode):
                    self.add(name, link=archive.read(entry).decode("ascii"))
                else:
                    check(stat.S_ISREG(mode))
                    if system != "darwin":
                        if name == "resources/default_app.asar":
                            continue
                        if name == binary:
                            name = NAMES[system]
                    self.add(name, archive.read(entry), bool(mode & 0o111))
        if system == "darwin":
            for name, item in self.records.items():
                if item["kind"] == "link":
                    dest = framework_link(name, item["to"])
                    check(dest in self.records and self.records[dest]["kind"] != "link")
            self.add(NAMES[system], COMMAND, True)
        required = [NAMES[system]] + ([binary] if system == "darwin" else [])
        check(all(self.records[name]["executable"] for name in required))

    def application(self, folder, *, controller=None, services=None):
        file = folder / "build.json"
        check(file.is_file() and file.resolve() == file and file.stat().st_nlink == 1 and file.stat().st_size <= 2**21)
        manifest = file.read_bytes()
        fingerprint = digest(manifest)
        check(folder.name == self.target["id"] + "-" + fingerprint[:16])
        build = json.loads(manifest)
        check(build["format"] == 1 and build["target"] == self.target and build["electron"] == MATRIX["electron"])
        check(not {"controller", "services", "profilePreview"}.intersection(build))
        files = build["files"]
        check({"NOTICES.txt", "app/LICENSE", "app/NOTICE", "app/src/main.cjs", "app/package.json",
               "resources/manifest.json"}.issubset(files))
        original_size = len(manifest)
        remaining = LIMIT - original_size - 65
        for name, expected in files.items():
            check(name == "NOTICES.txt" or name.startswith(("app/", "presentation/", "resources/")))
            file = folder / safe(name)
            check(file.is_file() and file.resolve() == file and file.stat().st_nlink == 1 and
                  file.stat().st_size <= remaining)
            data = file.read_bytes()
            check(digest(data) == expected, "application changed while packaging")
            if name == "NOTICES.txt" and controller:
                from preview_pads import notice
                data += notice(controller[0])
                files[name] = digest(data)
            remaining -= len(data)
            self.add("resources/" + name, data)
        helpers = {}
        if controller:
            mode, key, helpers["pads"] = controller
            check({"app/tools/pads.cjs", "app/reference/sdl.json"}.issubset(files))
            build["controller"] = {"mode": mode, "id": key}
        if services:
            check(set(services) <= {"channel", "power"} and "app/src/host/native-helper.cjs" in files)
            build["services"] = {}
            for kind, (key, selected) in services.items():
                build["services"][kind] = key
                helpers[kind] = selected
        for kind, selected in helpers.items():
            for name, data in selected.items():
                check(name.startswith(f"host/{kind}/") and name not in files)
                self.add("resources/" + name, data)
                files[name] = digest(data)
                remaining -= len(data)
        if helpers:
            manifest = (json.dumps(build, indent=2, sort_keys=True) + "\n").encode()
            check(remaining >= len(manifest) - original_size and len(manifest) <= 2**21)
            fingerprint = digest(manifest)
        self.add("resources/build.json", manifest)
        self.add("resources/teleos.sha256", (fingerprint + "\n").encode())

    def finish(self):
        # Add only the named player agreement, default and optional guide.
        # Local settings and other files beside them stay behind.
        for source, dest in (("player/AGENTS.md.in", "AGENTS.md"), ("player/" + DEFAULT, DEFAULT),
                             ("docs/agent-game-testing.md", "GAME-TESTING.md")):
            file = ROOT / source
            check(file.resolve() == file and file.is_file() and file.stat().st_nlink == 1
                  and file.stat().st_size <= 16384, "invalid player template")
            self.add(dest, file.read_bytes())
        player_files(self.records)
        record = {"format": 1, "target": self.target, "electron": MATRIX["electron"],
                  "entry": NAMES[self.system], "members": self.records}
        self.add(INDEX, (json.dumps(record, sort_keys=True, indent=2) + "\n").encode())
        return digest(self.data[INDEX])


def permissions(item):
    return 0o644 if item["kind"] == "file" and not item["executable"] else 0o755
