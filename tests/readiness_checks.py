from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from readiness import Evidence, MATRIX, ROOT, ev, raw_env, publish_local, validate_output, local_folder
from readiness_results import check_tests, structured, WARNING, desktop
from check_environment import arch, volumes
from contract.safety import Invalid


class Safety(unittest.TestCase):
    def test_windows_volumes_and_machine(self):
        self.assertTrue(volumes(range(4), lambda _: ("NTFS", True)))
        for n in range(4):
            for bad in (("NTFS", False), ("ReFS", True), ("FAT32", False), ("", True)):
                self.assertFalse(volumes(range(4), lambda i: bad if n == i else ("NTFS", True)))
        self.assertEqual(arch("AMD64"), "x64")
        self.assertEqual(arch("AARCH64"), "arm64")
        with self.assertRaises(ValueError):
            arch("x86")

    def test_runner_credentials_never_enter_checks(self):
        with patch.dict("os.environ", {"GITHUB_TOKEN": "test", "ACTIONS_CACHE_URL": "test", "GH_TOKEN": "test",
                                       "NODE_AUTH_TOKEN": "test", "SSH_AUTH_SOCK": "test"}, clear=True):
            self.assertNotIn("test", raw_env(Path(".")).values())

    def test_empty_missing_or_skipped(self):
        good = "✔ example\n" + "".join("ℹ " + key + " " + str(n) + "\n" for key, n in
                 zip(("tests", "pass", "fail", "cancelled", "skipped", "todo"), (1, 1, 0, 0, 0, 0)))
        self.assertEqual(check_tests(good, False)[0], 1)
        for bad in ("", good + good, good.replace("pass 1", "pass 0"), good.replace("skipped 0", "skipped 1"),
                    good.replace("✔", "✖")):
            with self.assertRaises(ValueError):
                check_tests(bad, False)
        with self.assertRaises(ValueError):
            check_tests(good, True)
        with self.assertRaises(ValueError):
            desktop("No completed desktop report", "linux-arm64", "b" * 40, "virtualized", True)

    def test_untrusted_console(self):
        for sample in ("", "TELEOS_GAME []", 'TELEOS_GAME {"x":1,"x":2}', "TELEOS_GAME {}\nTELEOS_GAME {}",
                       "TELEOS_GAME {}\n" + WARNING, "TELEOS_CONSOLE {}"):
            with self.assertRaises(ValueError):
                structured(sample, "TELEOS_GAME")

    def test_recorded_boolean_is_not_process_success(self):
        env = dict(os=dict(family="linux", version="6.12"), machine="arm64", backend="xvfb",
                   processes={key: dict(arch="arm64", version=v) if v else None for key, v in
                              dict(node="24.12.0", python="3.12.4", electron=MATRIX["electron"],
                                   helper=None, app=None).items()})
        def sample():
            with patch.dict("os.environ", {"GITHUB_RUN_ID": "13"}):
                return Evidence("linux-arm64", "b" * 40, "virtualized", env, True)
        evidence = sample()
        self.assertTrue(evidence.renderer([dict(gpuExit=False, webgl=False, media=True)]))
        self.assertIn("no-webgl", evidence.limits)
        self.assertEqual(evidence.entries["WEB-09.shader"]["outcome"], "blocked")
        self.assertEqual(evidence.entries["WEB-09.video"]["outcome"], "passed")
        evidence.observe(["WEB-09.shader"], "host")
        self.assertEqual(evidence.entries["WEB-09.shader"]["outcome"], "blocked")
        evidence = sample()
        self.assertFalse(evidence.renderer([dict(gpuExit=True)]))
        doc = ev.decode(evidence.finish())
        self.assertTrue(all(obs["outcome"] == "blocked" for obs in doc["observations"]))
        self.assertIn("gpu-exit", doc["limitations"])
        doc["sourcePath"] = "private"
        with self.assertRaises(Invalid):
            ev.validate(doc, *ev.load_policy())
        with tempfile.TemporaryDirectory(dir=ROOT / ".local/tmp") as tmp:
            dest = Path(tmp) / "evidence"
            publish_local(dest, "report.json", evidence.finish())
            validate_output(dest, "report.json", True, "linux-arm64", "b" * 40)
            with self.assertRaises(OSError):
                publish_local(dest, "report.json", evidence.finish())
            (dest / "extra.log").touch()
            with self.assertRaises(ValueError):
                validate_output(dest, "report.json", True, "linux-arm64", "b" * 40)


if __name__ == "__main__":
    local_folder(local_folder(ROOT / ".local") / "tmp")
    unittest.main()
