"""Exercise the two output formats with inert bytes, offline on any build host."""
from io import BytesIO
from pathlib import Path
import os
import stat
import subprocess
import sys
from struct import pack_into
import tempfile
from types import SimpleNamespace
import unittest
from zipfile import ZipFile, ZipInfo

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from archives import MACHINES, MATRIX
from check_preview import verify, temporary_root
from preview_layout import Layout, NAMES, digest, framework_link, MAC, permissions, DEFAULT, player_files, COMMAND
from portable import publish, file_digest
from notice_index import notice_index, GENERATED, GALLERY


def sample(target, extra=None):
    name, machines = MACHINES[target["platform"]]
    system = target["platform"]
    cpu = machines[target["arch"]]
    header = bytearray(512)
    if system == "win32":
        header[:2] = b"MZ"
        pack_into("<I", header, 60, 128)
        pack_into("<4sH", header, 128, b"PE\0\0", cpu)
    elif system == "linux":
        header[:6] = b"\x7fELF\x02\x01"
        pack_into("<H", header, 18, cpu)
    else:
        pack_into("<II", header, 0, 0xfeedfacf, cpu)
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for file, data in [(name, header), ("LICENSE", b"one"), ("LICENSES.chromium.html", b"two"),
                           ("version", MATRIX["electron"].encode()), ("resources/default_app.asar", b"development")]:
            entry = ZipInfo(file)
            entry.external_attr = (stat.S_IFREG | (0o755 if file == name else 0o644)) << 16
            archive.writestr(entry, bytes(data))
        if extra:
            entry = ZipInfo(extra)
            entry.external_attr = (stat.S_IFLNK | 0o755) << 16
            archive.writestr(entry, b"../elsewhere")
    return output.getvalue()


def miniature(target):
    image = Layout(target)
    image.add(NAMES[image.system], b"preview", True)
    image.add("LICENSE", b"runtime")
    image.add("LICENSES.chromium.html", b"notices")
    image.add("resources/app/package.json", b"{}")
    image.add("resources/app/NOTICE", b"notice")
    image.add("resources/app/LICENSE", b"license")
    image.add("resources/NOTICES.txt", b"index")
    image.add("resources/build.json", b"{}")
    image.add("resources/teleos.sha256", b"checksum")
    return image


class Tests(unittest.TestCase):
    def test_mac_launcher(self):
        self.assertIn(b'--mark-unread', COMMAND)
        if os.name != "posix":
            return
        with tempfile.TemporaryDirectory(dir=temporary_root(), prefix="Mac launcher-") as folder:
            root = Path(folder)
            launcher = root / NAMES["darwin"]
            launcher.write_bytes(COMMAND)
            exe = root / "Electron.app/Contents/MacOS/Electron"
            exe.parent.mkdir(parents=True)
            exe.write_bytes(b"#!/bin/sh\nprintf '%s\\n' \"$@\"\n")
            exe.chmod(0o700)
            def run(*args):
                return subprocess.run(["/bin/sh", str(launcher), *args], stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, cwd=folder, timeout=5, text=True)
            for args in [[], ["--smoke"], ["--mark-unread", "demo.circuit-1"]]:
                result = run(*args)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.splitlines(), [str(root / "resources/app"), *args])
            for args in [["--mark-unread"], ["--mark-unread", ""], ["--mark-unread", "demo", "--smoke"],
                         ["--mark-unread", "--no-sandbox"], ["--mark-unread", "../path"],
                         ["--play", "demo"], ["--mark-unread", "x" * 121], ["--mark-unread", "demo; exit 0"]]:
                result = run(*args)
                self.assertEqual(result.returncode, 64)
                self.assertEqual(result.stdout, "")

    def test_runtime(self):
        for target in MATRIX["targets"]:
            data = sample(target)
            with self.assertRaises(ValueError):
                Layout(target).runtime(data)
            image = Layout(dict(target, sha256=digest(data)))
            image.runtime(data)
            self.assertIn(NAMES[target["platform"]], image.data)
            self.assertEqual("resources/default_app.asar" in image.records, target["platform"] == "darwin")
            wrong = "arm64" if target["arch"] == "x64" else "x64"
            with self.assertRaises(ValueError):
                Layout(dict(image.target, arch=wrong)).runtime(data)
            linked = sample(target, "alias")
            with self.assertRaises(ValueError):
                Layout(dict(target, sha256=digest(linked))).runtime(linked)

    def test_names(self):
        layout = Layout(MATRIX["targets"][0])
        layout.add("resources/app/file", b"one")
        for name in ("resources", "Resources/app/other", "resources/app/file", "resources/app/file/child",
                     ".git/config", "../other", "/absolute", "C:\\host", "a//b", "con", "COM¹.txt",
                     "thing:extra", "name.", "a/\u202eb", "name\x00", "a/./b"):
            with self.assertRaises(ValueError):
                layout.add(name, b"two")
        prefix = MAC + "Electron Framework.framework/"
        self.assertEqual(framework_link(prefix + "Versions/Current", "A"), prefix + "Versions/A")
        self.assertEqual(framework_link(prefix + "Helpers", "Versions/Current/Helpers"),
                         prefix + "Versions/A/Helpers")
        for link in ("../../Helpers", "Versions/Current/Other", "Versions/Current/Helpers/", "/Helpers"):
            with self.assertRaises(ValueError):
                framework_link(prefix + "Helpers", link)

    def test_resource_notices(self):
        app = {"LICENSE", "NOTICE", "entry.cjs"}
        names = ["Legal/LICENSE", "Legal/NOTICE", "Shops/One/NOTICE", "Shops/One/TeleOS-Shop.xml"]
        item = {"id": GALLERY, "version": "1", "destination": "Shops/One", "notices": ["mit", "media"]}
        bundle = {name: digest(name.encode()) for name in names}
        manifest = {"files": bundle, "resources": [item], "notices": {"mit": names[0], "media": names[1]}}
        plan = SimpleNamespace(content=b"synthetic", manifest=manifest)
        extras = {"presentation": {"LICENSE": digest(b"one"), "NOTICE": digest(b"two")}}
        files = {"app/" + name: digest(name.encode()) for name in app | GENERATED}
        files.update({"resources/" + name: value for name, value in bundle.items()})
        files["resources/manifest.json"] = digest(plan.content)
        files.update({"presentation/" + name: value for name, value in extras["presentation"].items()})

        def index(entries):
            return notice_index(entries, plan, app, extras)

        result = index(files)
        self.assertIn(b"resources/Shops/One/NOTICE", result)
        self.assertIn(b"presentation/NOTICE", result)
        self.assertEqual(result, index(dict(reversed(list(files.items())))))
        for name in files:
            missing = dict(files)
            del missing[name]
            with self.assertRaises(ValueError):
                index(missing)
            with self.assertRaises(ValueError):
                index({**files, name: digest(b"")})
            if not name.startswith("app/"):
                with self.assertRaises(ValueError):
                    index({**files, name: digest(b"different")})
        for extra in ["personal.txt", "app/note", "presentation/photo", "resources/other"]:
            with self.assertRaises(ValueError):
                index({**files, extra: digest(b"unreviewed")})
        del files["resources/Shops/One/NOTICE"], bundle["Shops/One/NOTICE"]
        with self.assertRaises(ValueError):
            index(files)

    def test_player_defaults(self):
        for target in MATRIX["targets"]:
            image = miniature(target)
            image.finish()
            self.assertEqual(image.data[DEFAULT], b"0\n")
            self.assertIn(b"Yes, I understand", image.data["AGENTS.md"])
            for name in ["Settings/CONTRIBUTOR.local.conf", "settings/More.txt",
                         "Settings/Website.local.conf", "resources/app/Contributor.local.conf"]:
                with self.assertRaises(ValueError):
                    player_files({**image.records, name: image.records[DEFAULT]})
            for changes in [{"sha256": digest(b"1\n")}, {"executable": True}, {"kind": "link"}]:
                with self.assertRaises(ValueError):
                    player_files({**image.records, DEFAULT: {**image.records[DEFAULT], **changes}})

    def test_repeat_and_preserve(self):
        with tempfile.TemporaryDirectory(dir=temporary_root()) as base:
            for target in MATRIX["targets"]:
                image = miniature(target)
                image.finish()
                file, fingerprint = publish(image, Path(base))
                self.assertEqual(file_digest(file), fingerprint)
                self.assertEqual(publish(image, Path(base)), (file, fingerprint))
                self.assertEqual(file.suffix, ".zip" if target["platform"] == "win32" else ".gz")
                file.write_bytes(b"existing")
                with self.assertRaises(ValueError):
                    publish(image, Path(base))
                self.assertEqual(file.read_bytes(), b"existing")

    def test_relocated_copy(self):
        with tempfile.TemporaryDirectory(dir=temporary_root()) as base:
            target = next(t for t in MATRIX["targets"] if t["platform"] == sys.platform)
            image = miniature(target)
            trusted = image.finish()
            root = Path(base) / "Another folder"
            root.mkdir()
            for name, item in sorted(image.records.items()):
                file = root / name
                if item["kind"] == "directory":
                    file.mkdir()
                else:
                    file.write_bytes(image.data[name])
                    file.chmod(permissions(item))
            self.assertEqual(verify(root, trusted), target)
            with self.assertRaises(ValueError):
                verify(root, "0" * 64)
            extra = root / "other"
            extra.write_bytes(b"extra")
            with self.assertRaises(ValueError):
                verify(root, trusted)
            extra.unlink()
            notice = root / "LICENSE"
            os.link(notice, Path(base) / "elsewhere")
            with self.assertRaises(ValueError):
                verify(root, trusted)
            notice.unlink()
            with self.assertRaises(ValueError):
                verify(root, trusted)
            notice.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                verify(root, trusted)


if __name__ == "__main__":
    unittest.main()
