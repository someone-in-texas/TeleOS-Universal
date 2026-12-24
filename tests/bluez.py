"""Check the native paired controller protocol with a mock DBus table."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PAD = "/org/bluez/hci0/dev_02_00_00_00_00_01"
STICK = "/org/bluez/hci1/dev_02_00_00_00_00_01"
CONNECT = f"B1 set {PAD} 000508 0\n"


@unittest.skipUnless(sys.platform in ("darwin", "linux"), "Use a POSIX development host")
class Paired(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        out = ROOT / "out"
        out.mkdir(exist_ok=True)
        if out.resolve() != out or (out / ".git").exists():
            raise ValueError("Use a direct output directory")
        temp = tempfile.TemporaryDirectory(dir=out, prefix=".bluez-")
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.binary = cls.root / "mock"
        for source in (ROOT / "native/bluetooth.c", ROOT / "tests/bluez.c"):
            if source.resolve() != source or source.stat().st_nlink != 1:
                raise ValueError("Expected the original C source")
        env = dict(os.environ, TMPDIR=temp.name, CLANG_MODULE_CACHE_PATH=str(cls.root / "modules"))
        subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", str(ROOT / "tests/bluez.c"),
                        "-o", str(cls.binary)], cwd=cls.root, env=env, timeout=30, check=True)

    def request(self, mode, command, status=0):
        reply = subprocess.run([str(self.binary), mode], cwd=self.root, env={}, timeout=2,
                               input=command, text=True, capture_output=True)
        self.assertEqual(reply.returncode, status, reply.stderr)
        self.assertEqual(reply.stderr, "")
        return reply.stdout

    def test_list(self):
        self.assertEqual(self.request("list", "B1 list\n"),
                         f"B1\nP {PAD} 000508 0 5061640A\nP {STICK} 002504 1 \nEND\n")

    def test_checked_connections(self):
        for action in (CONNECT, f"B1 set {STICK} 002504 1\n"):
            self.assertEqual(self.request("change", action), "B1\nOK\nEND\n")
            self.assertEqual(self.request("refused", action), "B1\nUNCHANGED\nEND\n")

    def test_recheck(self):
        for mode in ("unpaired", "replaced", "connected"):
            self.assertEqual(self.request(mode, CONNECT), "B1\nUNCHANGED\nEND\n")
        for change in (f"{PAD} 000508 1", f"{STICK} 000508 0", f"{PAD}/.. 000508 0",
                       f"{PAD} 000504 0", "unknown 000508 0", "Pair", "RemoveDevice"):
            self.assertEqual(self.request("stale", f"B1 set {change}\n"), "B1\nUNCHANGED\nEND\n")

    def test_invalid_or_unavailable(self):
        for mode in ("denied", "malformed"):
            self.assertNotIn("END", self.request(mode, "B1 list\n", 1))
        for command in ("", "B1 list", "B1 find\n", "B1 list\n" + CONNECT, CONNECT + CONNECT,
                        "B1 radio\n", "B1 remove\n", "B1 set " + "a" * 200, "B1 list\0\n"):
            self.assertNotIn("END", self.request("bad", command, 1))


if __name__ == "__main__":
    unittest.main()
