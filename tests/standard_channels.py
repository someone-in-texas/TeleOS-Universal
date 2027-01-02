"""Offline helper selection and marker tests. No production directories or network."""
import ctypes
import errno
from io import BytesIO
import os
from pathlib import Path
import stat
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root / "tools"), str(root / "native")]
from archives import MATRIX
import portable
import read_channels as reader
import standard_channels as checkout

PRIMARY = [item for item in MATRIX["targets"] if item["support"] == "primary"]


class Preparation(unittest.TestCase):
    def test_select_compiler_only_for_the_native_target(self):
        for target in PRIMARY:
            other = next(item for item in PRIMARY if item != target)
            with patch.object(checkout, "native_target", return_value=target), \
                    patch.object(checkout, "toolchain", return_value=None) as compiler, \
                    patch.object(checkout, "compile_helper", return_value="chosen") as build:
                self.assertIsNone(checkout.standard_build(other))
                compiler.assert_not_called()
                self.assertIsNone(checkout.standard_build(target))
                build.assert_not_called()
                compiler.return_value = ("fixed compiler", {})
                self.assertEqual(checkout.standard_build(target), "chosen")
                build.assert_called_once_with("channel", toolchain=compiler.return_value)
                build.side_effect = subprocess.CalledProcessError(1, "compiler")
                self.assertIsNone(checkout.standard_build(target))
                build.side_effect = ValueError("invalid application")
                with self.assertRaises(ValueError):
                    checkout.standard_build(target)

    def test_default_archive_and_explicit_options(self):
        args = SimpleNamespace(no_channel_helper=False)
        for target in MATRIX["targets"]:
            service = ("chosen", {"source": b"fixture"})
            with patch.object(portable.preview_helpers, "requested", side_effect=lambda *_: {}), \
                    patch.object(portable, "standard_build", return_value="chosen") as build, \
                    patch.object(portable.preview_helpers, "selected", return_value=service[1]) as selected:
                if target["support"] == "primary":
                    self.assertEqual(portable.desktop_services(target, args), {"channel": service})
                    selected.assert_called_once_with(target, "channel", "chosen")
                    build.return_value = None
                    with patch.object(sys, "stderr") as err:
                        self.assertEqual(portable.desktop_services(target, args), {})
                        self.assertIn("omits package checks", str(err.write.mock_calls))
                else:
                    self.assertEqual(portable.desktop_services(target, args), {})
                    build.assert_not_called()
                build.reset_mock()
                self.assertEqual(portable.desktop_services(target, SimpleNamespace(no_channel_helper=True)), {})
                build.assert_not_called()
            with patch.object(portable.preview_helpers, "requested", return_value={"channel": service}), \
                    patch.object(portable, "standard_build") as build:
                self.assertEqual(portable.desktop_services(target, args), {"channel": service})
                with self.assertRaises(ValueError):
                    portable.desktop_services(target, SimpleNamespace(no_channel_helper=True))
                build.assert_not_called()

    def test_no_download_or_shell_when_compiler_is_missing(self):
        for target in PRIMARY:
            with patch.object(checkout, "native_target", return_value=target), \
                    patch.object(checkout, "standard_build", return_value=None), \
                    patch.object(sys, "argv", ["standard_channels.py"]):
                result = checkout.checkout()
                self.assertEqual(result["target"], target["id"])
                self.assertEqual(result["interpreter"], str(Path(sys.executable).resolve()))
                self.assertEqual(result["source"], checkout.sha256((root / "native/read_channels.py").read_bytes()).hexdigest())
                self.assertEqual(set(result), {"target", "interpreter", "source"})


class MarkerTests(unittest.TestCase):
    def test_direct_requires_two_proven_absences(self):
        for first in (False, True, None):
            for second in (False, True, None):
                expected = {(False, False): b"D", (True, False): b"P", (False, True): b"R"}
                self.assertEqual(reader.classify(first, second), expected.get((first, second), b"?"))

    @patch.object(errno, "ENODATA", getattr(errno, "ENODATA", 61), create=True)
    def test_linux_bound_descriptors(self):
        # Exercise ENODATA separately from EACCES, ENOTSUP and a malformed attribute.
        missing = OSError(errno.ENODATA, "absent")
        denied = OSError(errno.EACCES, "denied")
        other = OSError(getattr(errno, "ENOTSUP", 95), "unsupported")
        for attributes, code in [([missing, missing], b"D"), ([b"", missing], b"P"),
                                 ([missing, b""], b"R"), ([b"", b""], b"?"), ([b"bad", missing], b"?"),
                                 ([denied, missing], b"?"), ([missing, other], b"?")]:
            with patch.object(os, "fstat", return_value=SimpleNamespace(st_mode=stat.S_IFDIR)), \
                    patch.object(os, "getxattr", create=True, side_effect=attributes) as read:
                self.assertEqual(reader.linux_read(3), code)
                self.assertEqual([c.args for c in read.call_args_list],
                                 [(3, "user." + reader.SHOP), (3, "user." + reader.PROJECT)])
        with patch.object(os, "fstat", return_value=SimpleNamespace(st_mode=stat.S_IFREG)):
            self.assertEqual(reader.linux_read(3), b"?")

    def test_windows_stream_boundaries_and_unicode(self):
        seen = []
        def request(value):
            data = value.encode("utf-16-le")
            return (len(data) // 2).to_bytes(2, "little") + data
        def read(name):
            seen.append(name)
            return b"P" if name.endswith("1") else b"D"
        one, two = "C:\\Game 1", "D:\\Music 🎮"
        destination = BytesIO()
        reader.stream(BytesIO(b"\x02" + request(one) + request(two) + b"\x01" + request(one)), destination, read)
        self.assertEqual(destination.getvalue(), b"PDP")
        self.assertEqual(seen, [one, two, one])
        for data in [b"\0", b"\x07", b"\1", b"\1\x04", b"\1" + request(two)[:-1], b"\1" + request("\0abc"),
                     b"\1" + request("C:\\"), b"\1" + request("C:\\" + "a" * 4000)]:
            with self.assertRaises(ValueError):
                reader.stream(BytesIO(data), BytesIO(), read)

    def test_windows_read_only_and_identity(self):
        for first, second, result in [(False, False, b"D"), (True, False, b"P"), (False, True, b"R"),
                                      (True, True, b"?"), (None, False, b"?")]:
            fake = Mock()
            config = {"volume": "NTFS", "match": True, "size": 0, "attr": 0x10, "flags": 0x40000}
            def opened(path, access, share, security, create, flags, template):
                self.assertEqual((share, security, create, flags, template), (3, None, 3, 0x02200000, None))
                if access == 0x80:
                    return 1
                self.assertEqual(access, 0x80000000)
                value = first if path.endswith(":" + reader.SHOP + ":$DATA") else second
                return 2 if value else ctypes.c_void_p(-1).value
            def info(handle, target):
                target._obj.attributes = config["attr"]
                target._obj.index_low = 1 if config["match"] else handle
                return True
            def volume(handle, name, length, serial, max_len, flags, fs, size):
                fs.value = config["volume"]
                flags._obj.value = config["flags"]
                return True
            def size(handle, dest):
                dest._obj.value = config["size"]
                return True
            fake.CreateFileW.side_effect = opened
            fake.GetFileInformationByHandle.side_effect = info
            fake.GetVolumeInformationByHandleW.side_effect = volume
            fake.GetFileSizeEx.side_effect = size
            fake.CloseHandle.return_value = True
            with patch.object(ctypes, "WinDLL", create=True, return_value=fake), \
                    patch.object(ctypes, "get_last_error", create=True, return_value=5 if first is None else 2):
                read = reader.windows_reader()
                self.assertEqual(read("C:\\Game"), result)
                for path in ("C:\\", "\\\\server\\share", "C:\\Game:other", "C:/Game"):
                    self.assertEqual(read(path), b"?")
                changes = {"attr": 0x410, "volume": "FAT", "flags": 0}
                if first or second:
                    changes.update(match=False, size=1)
                for name, value in changes.items():
                    with patch.dict(config, {name: value}):
                        self.assertEqual(read("C:\\Game"), b"?")

    def test_no_mutating_protocol(self):
        for platform in ("linux", "win32", "darwin"):
            with patch.object(sys, "platform", platform):
                for args in [[], ["adopt"], ["mark"], ["repository"], ["scan", "17"],
                             ["scan", "0"], ["exchange"], ["read", "untrusted"]]:
                    with self.assertRaises(ValueError):
                        reader.main(args)


if __name__ == "__main__":
    unittest.main()
