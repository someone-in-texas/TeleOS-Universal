"""Exercise bundle layout and file checks without Apple tools or executable code."""
import json
import os
from pathlib import Path
import plistlib
from struct import pack
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from archives import MATRIX, MACHINES
from check_preview import temporary_root
from mac_layout import (CONTENTS, RESOURCES, DEFAULT, EXECUTABLE, HELPERS, IDENTIFIER, TITLE,
                        app_layout, executable_paths)
from mac_preview import populate, inspect
from preview_layout import Layout, digest, MAC, NAMES

MACS = [t for t in MATRIX["targets"] if t["platform"] == "darwin"]


def fixture(target):
    image = Layout(target)
    original = MATRIX["electron"]
    image.add(NAMES["darwin"], b"launcher", True)
    image.add("version", original.encode())
    image.add("LICENSE", b"license")
    image.add("LICENSES.chromium.html", b"notices")
    image.add(RESOURCES + "en.lproj")
    image.add(RESOURCES + "pt_BR.lproj")
    image.add(RESOURCES + "default_app.asar", b"stock app")
    image.add(RESOURCES + "electron.icns", b"icon")
    image.add(CONTENTS + "Info.plist", plistlib.dumps({
        "CFBundlePackageType": "APPL", "CFBundleIdentifier": "com.github.Electron",
        "CFBundleVersion": original, "CFBundleName": "Electron", "CFBundleExecutable": "Electron",
        "ElectronAsarIntegrity": {"Resources/default_app.asar": {}}}))
    for role in HELPERS:
        label = "Electron Helper" + role
        image.add(MAC + label + ".app/Contents/Info.plist", plistlib.dumps({
            "CFBundlePackageType": "APPL", "CFBundleIdentifier": "com.github.Electron.helper",
            "CFBundleName": label}))
    for name in executable_paths():
        header = pack("<II", 0xfeedfacf, MACHINES["darwin"][1][target["arch"]])
        image.add(name.replace(TITLE, "Electron"), header, True)
    files = {"app/package.json": b'{"version":"0.0.0"}', "app/src/main.cjs": b"test",
             "resources/manifest.json": b"{}", "NOTICES.txt": b"notices"}
    for name, data in files.items():
        image.add("resources/" + name, data)
    build = json.dumps({"format": 1, "electron": original, "target": target,
                        "files": {k: digest(v) for k, v in files.items()}}).encode()
    image.add("resources/build.json", build)
    image.add("resources/teleos.sha256", (digest(build) + "\n").encode())
    image.finish()
    return image


class MacAppTests(unittest.TestCase):
    def test_layout(self):
        for target in MACS:
            with self.subTest(arch=target["arch"]):
                original = fixture(target)
                before = dict(original.data)
                image = app_layout(original)
                self.assertEqual(before, original.data)
                self.assertNotIn(RESOURCES + "default_app.asar", image.records)
                self.assertNotIn(NAMES["darwin"], image.records)
                self.assertIn(EXECUTABLE, image.records)
                info = plistlib.loads(image.data[CONTENTS + "Info.plist"])
                self.assertEqual(info["CFBundleIdentifier"], IDENTIFIER)
                self.assertEqual(info["CFBundleExecutable"], TITLE)
                self.assertNotIn("ElectronAsarIntegrity", info)
                identifiers = set()
                for role in HELPERS:
                    name = TITLE + " Helper" + role
                    base = MAC + name + ".app/Contents/"
                    helper = plistlib.loads(image.data[base + "Info.plist"])
                    self.assertEqual(helper["CFBundleExecutable"], name)
                    self.assertIn(base + "MacOS/" + name, image.records)
                    identifiers.add(helper["CFBundleIdentifier"])
                self.assertEqual(len(identifiers), len(HELPERS))
                self.assertTrue(all(key.startswith(IDENTIFIER + ".helper") for key in identifiers))
                raw = image.data[RESOURCES + "build.json"]
                manifest = json.loads(raw)
                self.assertEqual(manifest["locales"], ["en.lproj", "pt_BR.lproj"])
                self.assertEqual(image.data[RESOURCES + "teleos.sha256"], (digest(raw) + "\n").encode())
                self.assertEqual(image.data[RESOURCES + DEFAULT], b"0\n")
                self.assertIn(b"## Quick pass", image.data[RESOURCES + "GAME-TESTING.md"])
                for key, value in manifest["files"].items():
                    self.assertEqual(digest(image.data[RESOURCES + key]), value)

    def test_reject(self):
        for key, data in [(CONTENTS + "MacOS/Electron", b"wrong machine"), (DEFAULT, b"1\n"),
                          ("resources/app/src/main.cjs", b"wrong code"), ("version", b"0"),
                          ("resources/teleos.sha256", b"0" * 64)]:
            changed = fixture(MACS[0])
            changed.data[key] = data
            with self.assertRaises(ValueError):
                app_layout(changed)
        for name, executable in [(MAC + "Unexpected", True), ("personal.txt", False),
                                 (RESOURCES + "en.lproj/extra", False)]:
            changed = fixture(MACS[1])
            changed.add(name, b"extra", executable)
            with self.assertRaises(ValueError):
                app_layout(changed)

    def test_stage(self):
        image = app_layout(fixture(MACS[0]))
        with tempfile.TemporaryDirectory(dir=temporary_root()) as temp:
            app = Path(temp) / (TITLE + ".app")
            populate(app, image)
            with self.assertRaises(FileExistsError):
                populate(app, image)
            # POSIX executable mode checks require a Unix filesystem.
            if os.name == "nt":
                return
            before = inspect(app, image, False)
            unexpected = app / "Contents/Resources/en.lproj/extra.txt"
            unexpected.write_bytes(b"extra")
            with self.assertRaises(ValueError):
                inspect(app, image, False)
            unexpected.unlink()
            self.assertEqual(before, inspect(app, image, False))
            with self.assertRaises(ValueError):
                inspect(app, image, True)
            (app / "Contents/Resources/NOTICES.txt").write_text("changed")
            with self.assertRaises(ValueError):
                inspect(app, image, False)


if __name__ == "__main__":
    unittest.main()
