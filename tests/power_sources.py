"""Run the Linux reader on synthetic power supply files, without device access."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(sys.platform in ("darwin", "linux"), "Use a POSIX development host")
class Supplies(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        out = ROOT / "out"
        out.mkdir(exist_ok=True)
        if out.resolve() != out or (out / ".git").exists():
            raise ValueError("Use a direct output directory")
        temp = tempfile.TemporaryDirectory(dir=out, prefix=".read-power-")
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.binary = cls.root / "reader"
        source = ROOT / "native/power.c"
        if source.resolve() != source or source.stat().st_nlink != 1:
            raise ValueError("Expected the original C source")
        env = dict(os.environ, TMPDIR=temp.name, CLANG_MODULE_CACHE_PATH=str(cls.root / "modules"))
        subprocess.run(["cc", "-DTELEOS_TEST_SUPPLIES", "-std=c11", "-Wall", "-Wextra", "-Werror",
                        str(source), "-o", str(cls.binary)], cwd=cls.root, env=env, timeout=30, check=True)

    def setUp(self):
        case = tempfile.TemporaryDirectory(dir=self.root)
        self.addCleanup(case.cleanup)
        self.cwd = Path(case.name)
        self.folder = self.cwd / "power_supply"

    def add(self, name, **properties):
        node = self.folder / name
        node.mkdir(exist_ok=True, parents=True)
        for field, text in properties.items():
            (node / field).write_text(str(text) + "\n", encoding="utf-8")
        return node

    def expect(self, value):
        actual = subprocess.check_output([self.binary], cwd=self.cwd, env={}, timeout=5)
        self.assertEqual(actual, ("P1 " + value + "\n").encode())

    def test_absent_inaccessible_and_device_scope(self):
        self.expect("unknown absent -1 -1 0")
        self.folder.mkdir()
        self.expect("ac absent -1 -1 0")
        self.add("UPS", type="UPS", capacity=14, online=1)
        self.add("BAT0", type="Battery", present=0, capacity=10, status="Discharging")
        self.add("BAT1", type="Battery", present=1, capacity=5, status="Discharging", scope="Device")
        self.add("accessory", type="Battery", capacity=1, status="Discharging")
        self.expect("ac absent -1 -1 0")
        self.add("missing")
        self.expect("ac unavailable -1 -1 0")

    def test_supply_determines_discharge_and_charging_is_separate(self):
        self.add("BAT0", type="Battery", capacity=15, status="Discharging")
        self.expect("dc internal 15 100 0")
        self.add("USB", type="USB_PD", online=1)
        self.expect("ac internal 15 100 0")
        self.add("BAT0", status="Charging", capacity=27)
        self.expect("ac internal 27 100 1")
        self.add("BAT0", status="Not charging", capacity=80)
        self.expect("ac internal 80 100 0")
        self.add("USB", online=0)
        self.expect("unknown internal 80 100 0")
        self.add("BAT0", status="Charging")
        self.expect("ac internal 80 100 1")

    def test_deterministic_order_changing_hardware_and_ambiguous_properties(self):
        self.add("BAT1", type="Battery", status="Discharging", capacity=88)
        first = self.add("BAT0", type="Battery", status="Discharging", capacity=12)
        self.expect("dc internal 12 100 0")
        for capacity in ["", -1, 101, "50%", "20\n30", "14\0", " " * 256]:
            self.add("BAT0", capacity=capacity)
            self.expect("dc internal -1 100 0")
        (first / "capacity").unlink()
        (first / "capacity").symlink_to(self.folder / "BAT1" / "capacity")
        self.expect("dc internal -1 100 0")
        self.add("BAT0", present=0)
        self.expect("dc internal 88 100 0")
        self.add("Aux", type="Battery", scope="System", status="Discharging", capacity=0)
        self.expect("dc internal 0 100 0")

    def test_bounded_inventory_and_no_runtime_path_switch(self):
        for n in range(65):
            self.add("BAT" + str(n), type="Battery", status="Discharging", capacity=n)
        self.expect("unknown absent -1 -1 0")
        error = subprocess.run([self.binary, "other"], cwd=self.cwd, env={}, timeout=5, capture_output=True)
        self.assertEqual((error.returncode, error.stdout), (2, b""))


if __name__ == "__main__":
    unittest.main()
