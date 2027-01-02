"""Exercise the two output formats with inert bytes, offline on any build host."""
from io import BytesIO
from pathlib import Path
import json
import os
import stat
import subprocess
import sys
from struct import pack_into
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from archives import MACHINES, MATRIX
import preview_helpers as helpers
import preview_pads as pads
from check_preview import GRAPHICS_WARNING, check_refusal, console_output, preview_command, verify, temporary_root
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
    def test_console_diagnostics(self):
        command = ["preview", "--smoke"]
        partial = (b"Console check +0.0s  Home, game and Gallery\r\n"
                   b"Console check +76.2s  Public shops\r\n"
                   b"Console check +87.9s  Private Name\n"
                   b"Console check +88.1s  Shutdown\x1b[0m\n"
                   b"Console check +89.")
        with patch("check_preview.sys.platform", "linux"), patch("check_preview.subprocess.run") as run:
            run.return_value.stdout = b"complete report"
            self.assertEqual(console_output("preview", "scratch", {}), b"complete report")
            run.assert_called_once_with(command, env={}, cwd="scratch", stdin=subprocess.DEVNULL,
                                        stdout=subprocess.PIPE, stderr=None, timeout=90, check=True)
            for error, message in [
                (subprocess.TimeoutExpired(command, 90, output=partial),
                 "Console smoke test timed out after 90 seconds. Public shops started at +76.2s."),
                (subprocess.CalledProcessError(1, command, output=partial),
                 "Console smoke test exited with status 1. Public shops started at +76.2s."),
                (subprocess.TimeoutExpired(command, 90), "Console smoke test timed out after 90 seconds."),
                (subprocess.TimeoutExpired(command, 90, output=b"Console check +0.0s  Preview profile\r\n"),
                 "Console smoke test timed out after 90 seconds. Preview profile started at +0.0s."),
            ]:
                run.side_effect = error
                with self.assertRaises(ValueError) as raised:
                    console_output("preview", "scratch", {})
                self.assertEqual(str(raised.exception), message)

    def test_checkpoint_diagnostics_exclude_child_text(self):
        labels = ("Save checkpoint", "Checkpoint callback timeout", "Checkpoint callback rejection",
                  "Missing checkpoint payload", "Unconfirmed checkpoint save",
                  "Suspended flight comparison", "Suspended Home")
        with patch("check_preview.preview_command") as run:
            for label in labels:
                lines = (f"Console check +1.2s  {label}\r\n"
                         "Console check +1.3s  Save checkpoint private name\n"
                         "Console check +1.4s  Checkpoint callback timeout\x1b[0m\n"
                         "Error /private/file")
                run.side_effect = subprocess.CalledProcessError(1, [], output=lines.encode())
                with self.assertRaises(ValueError) as raised:
                    console_output("preview", "scratch", {})
                self.assertEqual(str(raised.exception),
                                 f"Console smoke test exited with status 1. {label} started at +1.2s.")

    def test_refusal_preserves_the_original_session_and_creates_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            session = folder / "universal-test" / "console-v1"
            session.mkdir(parents=True)
            refused = subprocess.CompletedProcess([], 64, b"", b"")
            check_refusal(refused, folder, session)
            for reply in [subprocess.CompletedProcess([], 0, b"", b""),
                          subprocess.CompletedProcess([], 1, b"", b""),
                          subprocess.CompletedProcess([], 64, b"Marked private", b""),
                          subprocess.CompletedProcess([], 64, b"", b"Could not remove the temporary command profile.")]:
                with self.assertRaises(ValueError):
                    check_refusal(reply, folder, session)
            for extra in ("universal-other", "TeleOS Universal Preview/console-v1"):
                (folder / extra).mkdir(parents=True)
                with self.assertRaises(ValueError):
                    check_refusal(refused, folder, session)
                (folder / extra).rmdir()
            session.rmdir()
            with self.assertRaises(ValueError):
                check_refusal(refused, folder, session)

    def test_preview_captures_both_windows_processes_without_a_console(self):
        def run(command, *, env, stdout, stderr, timeout, check, **options):
            self.assertEqual(env, {"ELECTRON_NO_ATTACH_CONSOLE": "1"})
            self.assertEqual((timeout, check), (90, True) if command[-1] == "--smoke" else (30, False))
            stdout.write(b"Console check +2.5s  Preview window\r\n")
            stderr.write(b"private details\r\n")
            if check:
                raise subprocess.TimeoutExpired(command, timeout)
            return subprocess.CompletedProcess(command, 64)

        with tempfile.TemporaryDirectory(dir=temporary_root()) as folder, \
                patch("check_preview.subprocess.run", side_effect=run), patch("check_preview.sys.platform", "win32"):
            with self.assertRaises(ValueError) as raised:
                console_output("preview", folder, {})
            self.assertEqual(str(raised.exception),
                             "Console smoke test timed out after 90 seconds. Preview window started at +2.5s.")
            refused = preview_command("preview", ["--mark-unread", "example.bench"], folder, {}, 30, required=False)
            self.assertEqual(refused.returncode, 64)
            self.assertEqual(refused.stderr, b"private details\r\n")
            self.assertIn(b"Preview window", refused.stdout)
            self.assertEqual(list(Path(folder).iterdir()), [])

    def test_windows_file_output_accepts_complete_reports_and_rejects_oversize(self):
        def run(*args, stdout, stderr, **options):
            stdout.write(sample)
            stderr.write(GRAPHICS_WARNING + b"\r\n")
            return subprocess.CompletedProcess(args, 0)

        with tempfile.TemporaryDirectory(dir=temporary_root()) as folder, patch("check_preview.print") as warning, \
                patch("check_preview.subprocess.run", side_effect=run), patch("check_preview.sys.platform", "win32"):
            sample = b"TELEOS_CONSOLE {}\r\n"
            self.assertEqual(console_output("preview", folder, {}), sample)
            warning.assert_called_once_with(GRAPHICS_WARNING.decode("ascii"), file=sys.stderr)
            sample = b"x" * (2**20 + 1)
            with self.assertRaisesRegex(ValueError, "excessive preview output"):
                console_output("preview", folder, {})
            self.assertEqual(list(Path(folder).iterdir()), [])

    def test_review_graphics_after_console_exit(self):
        output = b"Console check +4.5s  Display recovery\r\nprivate\n" + GRAPHICS_WARNING + b"\n"
        with patch("check_preview.sys.platform", "linux"), patch("check_preview.subprocess.run") as run, \
                patch("check_preview.print") as warning:
            run.return_value.stdout = output
            self.assertEqual(console_output("preview", "scratch", {}), output)
            warning.assert_called_once_with(GRAPHICS_WARNING.decode("ascii"), file=sys.stderr)
            run.side_effect = subprocess.CalledProcessError(1, ["preview"], output=output)
            with self.assertRaises(ValueError) as raised:
                console_output("preview", "scratch", {})
            self.assertEqual(str(raised.exception), "Console smoke test exited with status 1. " +
                             GRAPHICS_WARNING.decode("ascii") + " Display recovery started at +4.5s.")

    def test_controller_inputs(self):
        # Stand-in executables are inert machine headers. An actual SDL
        # command is never run in the packaging suite.
        with tempfile.TemporaryDirectory(dir=temporary_root(), prefix="Pad build-") as work, \
                patch.dict(pads.LOCK, {"licenseSha256": digest(b"notice")}):
            root = Path(work)
            sources = {}
            for name in pads.INPUTS:
                source = root / name
                source.parent.mkdir(exist_ok=True, parents=True)
                source.write_bytes(b"input")
                sources[name] = digest(b"input")
            for target in MATRIX["targets"]:
                system = target["platform"]
                with ZipFile(BytesIO(sample(target))) as sample_zip:
                    header = sample_zip.read(MACHINES[system][0])
                binary = "teleos-pad.exe" if system == "win32" else "teleos-pad"
                for mode in ("virtual", "devices"):
                    info = {"format": 1, "mode": mode, "target": target["id"], "sdl": pads.LOCK["version"],
                            "sources": sources, "binary": digest(header), "license": digest(b"notice")}
                    contents = (json.dumps(info, sort_keys=True, indent=2) + "\n").encode()
                    key = digest(contents)
                    out = root / "out" / ("pads-" + key)
                    out.mkdir(parents=True)
                    (out / "helper.json").write_bytes(contents)
                    (out / "LICENSE.txt").write_bytes(b"notice")
                    (out / binary).write_bytes(header)

                    def select():
                        return pads.selected(target, mode, key, root=root)

                    self.assertEqual(select(), {"host/pads/" + binary: header, "host/pads/LICENSE.txt": b"notice",
                                                "host/pads/helper.json": contents})
                    self.assertIn(b"host/pads/LICENSE.txt", pads.notice(mode))
                    self.check_packaged_controller(root, target, mode, key, select())
                    for wrong_target, devices, virtual in [("all", [key], None), (target["id"], [key], [key]),
                                                           (target["id"], None, [key, key])]:
                        args = SimpleNamespace(target=wrong_target, device_pads=devices, virtual_pads=virtual)
                        with self.assertRaisesRegex(ValueError, "one controller build"):
                            pads.requested(target, args)
                    other = next(t for t in MATRIX["targets"] if t["platform"] == system and t["arch"] != target["arch"])
                    with self.assertRaisesRegex(ValueError, "architecture"):
                        pads.selected(other, mode, key, root=root)
                    with self.assertRaises(ValueError):
                        pads.selected(target, "devices" if mode == "virtual" else "virtual", key, root=root)
                    for value in ("", key[:16], "../" + key, key.upper(), None):
                        with self.assertRaises(ValueError):
                            pads.selected(target, mode, value, root=root)
                    alien = out / "extra"
                    alien.write_bytes(b"unselected")
                    with self.assertRaises(ValueError):
                        select()
                    alien.unlink()
                    for file in (out / binary, out / "helper.json", out / "LICENSE.txt", root / pads.INPUTS[-1]):
                        saved = file.read_bytes()
                        file.write_bytes(saved + b"wrong")
                        with self.assertRaises(ValueError):
                            select()
                        file.write_bytes(saved)
                    os.link(out / binary, root / "another")
                    with self.assertRaises(ValueError):
                        select()
                    (root / "another").unlink()
                    self.assertEqual((out / "helper.json").read_bytes(), contents)

    def application_fixture(self, root, target):
        names = ("NOTICES.txt", "app/LICENSE", "app/NOTICE", "app/src/main.cjs", "app/package.json",
                 "resources/manifest.json", "app/tools/pads.cjs", "app/reference/sdl.json",
                 "app/src/host/native-helper.cjs")
        files = {name: digest(name.encode()) for name in names}
        build = {"format": 1, "target": target, "electron": MATRIX["electron"], "files": files}
        manifest = (json.dumps(build, indent=2, sort_keys=True) + "\n").encode()
        folder = root / (target["id"] + "-" + digest(manifest)[:16])
        if not folder.exists():
            for name in names:
                file = folder / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(name.encode())
            (folder / "build.json").write_bytes(manifest)
        return folder, files, manifest

    def check_packaged_controller(self, root, target, mode, key, group):
        folder, files, manifest = self.application_fixture(root, target)
        layout = Layout(target)
        layout.application(folder, controller=(mode, key, group))
        current = layout.data["resources/build.json"]
        self.assertEqual(layout.data["resources/teleos.sha256"], (digest(current) + "\n").encode())
        upgraded = json.loads(current)
        self.assertEqual(upgraded["controller"], {"mode": mode, "id": key})
        self.assertEqual(upgraded["files"], {name: digest(layout.data["resources/" + name])
                                             for name in [*files, *group]})
        self.assertTrue(layout.data["resources/NOTICES.txt"].endswith(pads.notice(mode)))
        for name, data in group.items():
            self.assertFalse(layout.records["resources/" + name]["executable"])
            self.assertEqual(layout.data["resources/" + name], data)
        plain = Layout(target)
        plain.application(folder)
        self.assertEqual(plain.data["resources/build.json"], manifest)
        self.assertEqual(plain.data["resources/NOTICES.txt"], b"NOTICES.txt")
        self.assertFalse(any(name.startswith("resources/host") for name in plain.records))

    def test_desktop_helpers(self):
        for target in MATRIX["targets"]:
            system = target["platform"]
            with self.subTest(target=target["id"]), tempfile.TemporaryDirectory(dir=temporary_root()) as folder:
                root = Path(folder).resolve()
                (root / "native").mkdir()
                args = SimpleNamespace(target=target["id"], channel_helper=None, power_helper=None)
                self.assertEqual(helpers.requested(target, args, root=root), {})
                wanted = {}
                with ZipFile(BytesIO(sample(target))) as archive:
                    binary = archive.read(MACHINES[system][0])
                for kind, file in helpers.SOURCES.items():
                    name = "teleos-" + kind + (".exe" if system == "win32" else "")
                    source = root / "native" / file
                    source.write_bytes(file.encode())
                    manifest = {"format": 1, "target": target["id"], "source": digest(file.encode()),
                                "binary": digest(binary)}

                    def stage(info, data=binary):
                        raw = (json.dumps(info, sort_keys=True, indent=2) + "\n").encode()
                        key = digest(raw)
                        dest = root / "out" / (kind + "-" + key)
                        dest.mkdir(parents=True)
                        (dest / name).write_bytes(data)
                        (dest / "helper.json").write_bytes(raw)
                        return key, dest, raw

                    key, dest, raw = stage(manifest)
                    wanted[kind] = (key, {f"host/{kind}/{name}": binary, f"host/{kind}/helper.json": raw})
                    option = kind + "_helper"
                    setattr(args, option, [key])
                    self.assertEqual(helpers.requested(target, args, root=root), wanted)
                    folder, files, original = self.application_fixture(root, target)
                    layout = Layout(target)
                    layout.application(folder, services=wanted)
                    encoded = layout.data["resources/build.json"]
                    result = json.loads(encoded)
                    self.assertEqual(result["services"], {k: pair[0] for k, pair in wanted.items()})
                    self.assertNotIn("controller", result)
                    expected = dict(files)
                    for _, group in wanted.values():
                        for path, data in group.items():
                            self.assertEqual(layout.data["resources/" + path], data)
                            self.assertFalse(layout.records["resources/" + path]["executable"])
                            expected[path] = digest(data)
                    self.assertEqual(result["files"], expected)
                    self.assertEqual(layout.data["resources/teleos.sha256"], (digest(encoded) + "\n").encode())
                    self.assertEqual((folder / "build.json").read_bytes(), original)
                    for bad in [[key, key], [key[:16]], ["../outside"], [key + "\n"]]:
                        setattr(args, option, bad)
                        with self.assertRaises(ValueError):
                            helpers.requested(target, args, root=root)
                    setattr(args, option, [key])
                    args.target = "all"
                    with self.assertRaises(ValueError):
                        helpers.requested(target, args, root=root)
                    args.target = target["id"]
                    for path in [dest / name, source, dest / "helper.json"]:
                        before = path.read_bytes()
                        path.write_bytes(before + b"x")
                        with self.assertRaises(ValueError):
                            helpers.selected(target, kind, key, root=root)
                        path.write_bytes(before)
                    for change in [{"target": "wrong"}, {"extra": 1}, {"format": True}]:
                        wrong, _, _ = stage(dict(manifest, **change))
                        with self.assertRaises(ValueError):
                            helpers.selected(target, kind, wrong, root=root)
                    other = next(t for t in MATRIX["targets"] if t["platform"] == system and t != target)
                    with ZipFile(BytesIO(sample(other))) as archive:
                        data = archive.read(MACHINES[system][0])
                    wrong, _, _ = stage(dict(manifest, binary=digest(data)), data)
                    with self.assertRaisesRegex(ValueError, "architecture"):
                        helpers.selected(target, kind, wrong, root=root)
                    (dest / "extra").touch()
                    with self.assertRaises(ValueError):
                        helpers.selected(target, kind, key, root=root)
                    (dest / "extra").unlink()
                self.assertEqual(helpers.requested(target, args, root=root), wanted)
                with self.assertRaises(ValueError):
                    helpers.selected(target, "bluetooth", key, root=root)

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
            for args in [[], ["--smoke"], ["--gamepads"], ["--battery"], ["--managed-installs"],
                         ["--managed-installs", "--battery", "--gamepads"], ["--mark-unread", "demo.circuit-1"]]:
                result = run(*args)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.splitlines(), [str(root / "resources/app"), *args])
            for args in [["--smoke", "--gamepads"], ["--gamepads=other"], ["--gamepads", "--gamepads"],
                         ["--battery", "--smoke"], ["--managed-installs", "--managed-installs"],
                         ["--gamepads", "--battery", "--gamepads"], ["--battery=path"], ["--managed-installs="],
                         [""], ["--battery", "--mark-unread", "demo"], ["--smoke", "--managed-installs"],
                         ["--mark-unread"], ["--mark-unread", ""], ["--mark-unread", "demo", "--smoke"],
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
            self.assertIn(b"GAME-TESTING.md", image.data["AGENTS.md"])
            self.assertIn(b"## Quick pass", image.data["GAME-TESTING.md"])
            self.assertIn(b"## Catch accidental presses", image.data["GAME-TESTING.md"])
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
