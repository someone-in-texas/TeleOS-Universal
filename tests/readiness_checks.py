from pathlib import Path
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from readiness import (Evidence, MATRIX, ROOT, ev, raw_env, publish_local, validate_output, local_folder,
                       diagnoses, checkpoints)
import check_artifacts
from readiness_inputs import orbit
from readiness_results import verify_build_tests, PAIRED, check_tests, checkout_tests, structured, WARNING, desktop, verify_pair_tests, console
from check_environment import arch, volumes, linux_image, kernel_version
from contract.safety import Invalid
from readiness_install import INSTALL, RECOVERY, verify_instructions, verify_trials


class Safety(unittest.TestCase):
    def test_only_the_numeric_kernel_release_is_collected(self):
        self.assertEqual(kernel_version("6.12.117+deb13-cloud-arm64"), "6.12.117")
        self.assertEqual(kernel_version("7.0.0-21-generic"), "7.0.0")
        self.assertEqual(kernel_version("6.14.1+private-build"), "6.14.1")
        for release in ("v6.12", "host", "5.10.custom", "+machine", "1.2.3.4.5"):
            with self.assertRaises(ValueError):
                kernel_version(release)

    def test_verified_linux_release(self):
        for version in ("22.04", "24.04"):
            for cpu, suffix in (("arm64", "-arm"), ("x64", "")):
                self.assertEqual(linux_image(cpu, dict(ID="ubuntu", VERSION_ID=version)), "ubuntu-" + version + suffix)
        for release in ({}, dict(ID="ubuntu", VERSION_ID="24"), dict(ID="test", VERSION_ID="22.04")):
            with self.assertRaises(ValueError):
                linux_image("arm64", release)

    def test_no_raw_failure_text_in_diagnostics(self):
        self.assertEqual(list(checkpoints("Failed. Catalog started at +39.1s. Private data")),
                         ["Package 39 s Catalog"])
        self.assertEqual(list(checkpoints("Failed. Unknown started at +31.2s.")), [])
        self.assertEqual(list(checkpoints("Missing reader layout at 1.5 narrow device")), ["Reader 1.5x narrow"])
        self.assertEqual(list(checkpoints("Missing reader layout at 1.5 private")), [])
        self.assertEqual(diagnoses("EACCES private-path\nNo usable sandbox!\nEACCES\n"), ["chromium-sandbox", "access"])
        self.assertEqual(diagnoses("::warning::unknown compiler detail"), [])
        self.assertEqual(diagnoses("Desktop check failed: Home did not start\nprivate details"), ["home-start"])
        self.assertEqual(diagnoses("Desktop check failed: Home did not start [waiting for renderer] "
                                   "[waiting for toolbar] [waiting for private]"), ["home-start", "home-toolbar", "home-renderer"])
        self.assertEqual(diagnoses("Desktop check failed: Power reading unavailable"), ["power-read"])
        self.assertEqual(diagnoses("Check location: src/checks/settings.cjs:42:7 private details"),
                         ["settings-layout"])
        self.assertEqual(diagnoses("Check location: src/checks/not-public.cjs:10:4"), [])
        self.assertEqual(diagnoses("expected the tested Electron archive"), ["runtime-cache"])
        self.assertEqual(diagnoses("public input unavailable (HTTP 429) private"), ["input-unavailable"])
        self.assertEqual(diagnoses("public file differs from pin: private"), ["input-integrity"])
        self.assertEqual(diagnoses("wrong SDL digest"), ["input-integrity"])
        self.assertEqual(diagnoses("No such file or directory: 'cmake'"), ["missing-cmake"])
        self.assertEqual(diagnoses("CMake is required to build the controller helper"), ["missing-cmake"])
        self.assertEqual(diagnoses("Incomplete Windows session exits"), ["session-exits"])
        self.assertEqual(diagnoses("incomplete public input"), ["network"])
        self.assertEqual(diagnoses("public input deadline exceeded"), ["deadline"])
        self.assertEqual(diagnoses("Preview badge refusal timed out."), ["deadline", "preview-badge"])
        self.assertEqual(diagnoses("unexpected preview badge exit status"), ["preview-badge-status"])
        self.assertEqual(diagnoses("unexpected preview badge write"), ["preview-badge-write"])
        self.assertEqual(diagnoses("Console smoke test timed out after 90 seconds."),
                         ["deadline", "preview-console"])
        self.assertEqual(diagnoses("missing console result"), ["preview-receipt"])

    def test_reader_failure_shows_only_reviewed_stages(self):
        for stage in ("guard", "guard-timeout", "navigation", "navigation-timeout", "preload",
                      "renderer", "detached", "interaction"):
            self.assertEqual(diagnoses(f"Reader check failed ({stage}) private"), ["reader-" + stage])
        self.assertEqual(diagnoses("Reader check failed (unknown)"), [])
        for label in ("Source log", "Compiled log"):
            output = f"Last stage at +13.9s was {label}. private"
            self.assertEqual(list(checkpoints(output)), ["Desktop 13 s " + label])

    def test_filter_failure_shows_only_reviewed_stages(self):
        for stage in ("selection", "input", "worker", "preview", "strip"):
            self.assertEqual(diagnoses(f"Filter check failed ({stage}) private"), ["filter-" + stage])
        self.assertEqual(diagnoses("Filter check failed (unknown)"), [])
        self.assertEqual(diagnoses("Missing expected renderer state in filterFrame"), ["filter-frame"])
        self.assertEqual(diagnoses("Renderer check timed out in filterFrame"), [
            "deadline", "filter-frame", "renderer-time"])

    def test_unit_test_installation_diagnosis_omits_paths(self):
        self.assertEqual(diagnoses("Unit tests installed the desktop runtime in private"), ["runtime-during-tests"])

    def test_controller_summary_separates_input_presentation_and_cleanup(self):
        for stage in ("ready", "press", "hint", "release", "reset"):
            self.assertEqual(diagnoses("Controller check did not reach guest " + stage), ["guest-" + stage])
        for stage in ("partial", "protocol", "exit", "timeout", "reader"):
            self.assertEqual(diagnoses(f"Controller shutdown check failed ({stage}) private"),
                             ["controller-close-" + stage])
        self.assertEqual(diagnoses("Controller shutdown check failed (private)"), [])
        self.assertEqual(diagnoses("Expected a live guest hint after the fourth seat left"), ["guest-handoff"])
        self.assertEqual(diagnoses("Missing expected renderer state in playerHint"), ["guest-frame"])
        report = ("Controller shutdown check failed (partial)\nDesktop cleanup also failed\n"
                  "Desktop check failed: Controller check did not reach guest hint\n")
        self.assertEqual(diagnoses(report), ["guest-hint", "controller-close-partial", "cleanup"])

    def test_gallery_failure_omits_image_and_local_details(self):
        for stage in ("selection", "worker", "index", "count", "thumbnails", "photo"):
            self.assertEqual(diagnoses(f"Gallery check failed ({stage}) private"), ["gallery-" + stage])
        self.assertEqual(diagnoses("Gallery check failed (private)"), [])
        self.assertEqual(diagnoses("Missing expected renderer state in albumFrame"), ["gallery-frame"])

    def test_controller_and_shop_stages_omit_unknown_labels(self):
        labels = ["Guest controller hint", "Guest controller and rumble", "Guest controller Home",
                  "Shop import", "Shop audio", "Shop navigation", "Shop links", "Shop refresh",
                  "Shop install", "Shop offline launch", "Shop game close"]
        lines = [f"Console check +12.4s  {label}" for label in labels + ["Shop audio private"]]
        self.assertEqual(list(checkpoints("\n".join(lines))), ["Desktop 12 s " + name for name in labels])

    def test_interrupted_runs_report_only_reviewed_milestones_and_ordinals(self):
        text = ("Test marker start 1 1\nTest marker start 3 2\nTest marker end 3 2\n"
                "Test marker start 4 100\nTest marker fail 4 100\nTest marker start 4 22 private\n"
                "Test marker fail 1344 999\nTest marker fail 1 123456\n"
                "Console check +10.0s  Settings\nConsole check +11.0s  Secret page\n"
                "Check failed. Last stage at +28.1s was Home and media. To diagnose locally run node "
                "tools/run.cjs --smoke --play custom\nCheck location: src/checks/private.cjs:3:3")
        self.assertEqual(list(checkpoints(text)), ["Failed unit group 4 line 100", "Unfinished unit group 1 line 1",
                                                  "Desktop 10 s Settings", "Desktop 28 s Home and media"])
        self.assertEqual(diagnoses(text), ["desktop-probe", "runtime-game"])
        self.assertRegex(next(checkpoints("Check location: src/checks/console.cjs:5:10")),
                         r"^Application group \d+ line 5$")

    def test_only_reviewed_actions_output_is_announced(self):
        environment = dict(os=dict(family="linux", version="6.12"), machine="arm64", backend="xvfb",
                           processes={k: dict(arch="arm64", version=v) if v else None for k, v in
                                      dict(node="24.12.0", python="3.13.1", helper=None, app=None, electron=None).items()})
        sha = "b" * 40
        with patch.dict("os.environ", {"GITHUB_RUN_ID": "13"}):
            receipt = Evidence("linux-arm64", sha, "virtualized", dict(environment, image="ubuntu-22.04-arm"), True)
        receipt.limits.update({"no-helper", "no-electron", "partial"})
        receipt.observe(["BUILD-01"], "host", "failed", "assertion")
        seen = []
        with tempfile.TemporaryDirectory(dir=ROOT / ".local/tmp") as tmp, patch.object(check_artifacts, "ROOT", Path(tmp)):
            folder = Path(tmp)
            report = folder / "out/evidence"
            def collect(suite, run=13, commit=sha):
                check_artifacts.collect("linux-arm64", suite, commit, run, folder, lambda: seen.append(True))
            with self.assertRaises((ValueError, OSError, Invalid)):
                collect("quick")
            publish_local(report, "report.json", receipt.finish())
            for args in [("quick", 12), ("quick", 13, "c" * 40), ("consume",), ("other",)]:
                with self.assertRaises((ValueError, Invalid)):
                    collect(*args)
            self.assertEqual(seen, [])
            collect("quick")
            self.assertEqual((folder / "reviewed-results/report.json").read_bytes(), receipt.finish())
            with self.assertRaises(OSError):
                collect("quick")
            self.assertEqual(seen, [True])

            # A separate desktop failure remains in the report. Its pilot
            # may still be used only if the byte-for-byte check succeeds.
            destination = folder / "out/transfer"
            pilot = subprocess.check_output(["node", "-e",
                "process.stdout.write(require('./tools/exchange.cjs').expected(5))"], cwd=ROOT)
            publish_local(destination, "pilot.json", pilot)
            def full(key):
                base = folder / key
                base.mkdir()
                check_artifacts.collect("linux-arm64", "full", sha, 13, base, lambda: seen.append(key))
            full("independent")
            self.assertEqual((folder / "independent/reviewed-pilot/pilot.json").read_bytes(), pilot)
            self.assertEqual((folder / "independent/reviewed-results/report.json").read_bytes(), receipt.finish())
            (destination / "pilot.json").write_bytes(b"X" + pilot[1:])
            with self.assertRaises(subprocess.CalledProcessError):
                full("damaged")
            self.assertEqual(seen, [True, "independent", "damaged"])
            self.assertFalse((folder / "damaged/reviewed-pilot").exists())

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

    def test_both_actual_offline_build_test_names_are_required(self):
        source = (ROOT / "tests/build.test.cjs").read_text("utf-8")
        cases = re.findall(r"^test\('([^']+)',", source, re.M)
        verify_build_tests(cases)
        verify_build_tests([case + " (12.375ms)" for case in cases])
        self.assertEqual(diagnoses("Missing required offline build check"), ["build-check-missing"])
        for word in ("Comet Run", "Signal Bench"):
            partial = [name for name in cases if word not in name]
            with self.assertRaises(ValueError):
                verify_build_tests(partial + ["build all six payloads offline"])

    def test_offline_orbit_fixture_is_pinned_and_preserves_existing_staging(self):
        with tempfile.TemporaryDirectory(dir=ROOT / ".local/tmp") as tmp:
            project = Path(tmp)
            (project / ".local").mkdir()
            pin = Path("reference/mac/orbit.json")
            (project / pin.parent).mkdir(parents=True)
            shutil.copyfile(ROOT / pin, project / pin)
            source = Path("tests/fixtures/orbit")
            shutil.copytree(ROOT / source, project / source)
            with patch("http.client.HTTPSConnection", side_effect=AssertionError):
                orbit(project)
                orbit(project)
            saved = project / ".local/inputs/orbit/NOTICE"
            original = saved.read_bytes()
            self.assertEqual(original, (ROOT / source / "NOTICE").read_bytes())
            saved.write_bytes(b"preserve")
            with self.assertRaises(Invalid):
                orbit(project)
            self.assertEqual(saved.read_bytes(), b"preserve")
            saved.write_bytes(original)
            (project / source / "NOTICE").write_bytes(b"changed")
            with self.assertRaises(Invalid):
                orbit(project)
            self.assertEqual(saved.read_bytes(), original)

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

    def test_desktop_pairs_require_the_targeted_unit_not_just_the_id(self):
        names = [key + " " + title for key, title in PAIRED.items()]
        verify_pair_tests(names)
        for index, key in enumerate(PAIRED):
            partial = list(names)
            partial[index] = key + " unrelated"
            with self.assertRaises(ValueError):
                verify_pair_tests(partial)

    def test_install_rehearsal_requires_each_distinct_trial(self):
        titles = list(INSTALL + RECOVERY)
        verify_trials([s + " (1.2ms)" for s in titles])
        for title in titles:
            with self.assertRaises(ValueError):
                verify_trials([s for s in titles if s != title] + [title[:6] + " unrelated"])
            with self.assertRaises(ValueError):
                verify_trials(titles + [title])

    def test_install_instructions_match_the_checked_commands(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        guide = (ROOT / "docs/agent-install-instructions.md").read_text(encoding="utf-8")
        manifest = json.loads((ROOT / "package.json").read_bytes())
        verify_instructions(readme, guide, manifest)
        for changed in (readme.replace("Universal.git", "Elsewhere.git"),
                        readme.replace("--ignore-scripts", ""), readme + " --no-sandbox"):
            with self.assertRaises(ValueError):
                verify_instructions(changed, guide, manifest)
        with self.assertRaises(ValueError):
            verify_instructions(readme, guide.replace("Back Up All Saves", ""), manifest)
        manifest["scripts"]["console:smoke"] = "npm run console"
        with self.assertRaises(ValueError):
            verify_instructions(readme, guide, manifest)

    def test_git_update_needs_actual_recovery_and_contributor_checks(self):
        titles = ["UPD-11 tracked edits", "UPD-11 a locally diverged history", "UPD-11 exact fast-forward",
                  "UPD-11 interrupt after recording recovery", "AGENT-01 an untouched checkout",
                  "AGENT-01 an unignored, linked", "AGENT-02 an independent checkpoint root",
                  "AGENT-03 website review is opt-in"]
        for n, missing in enumerate(titles + [None]):
            names = [title for title in titles if title != missing]
            size = len(names)
            text = "".join("✔ " + title + " (1ms)\n" for title in names)
            text += f"ℹ tests {size}\nℹ pass {size}\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\n"
            if n == len(titles):
                self.assertEqual(checkout_tests(text), size)
            else:
                with self.assertRaises(ValueError):
                    checkout_tests(text)

    def test_desktop_diagnostics_hide_child_output(self):
        for code in ("timeout", "launch", "exit", "signal", "size", "format", "stderr"):
            text = "Desktop check failed: Power reading unavailable (" + code + ") private"
            self.assertEqual(diagnoses(text), ["power-read", "power-" + code])
        self.assertEqual(diagnoses("Desktop check failed: Power reading unavailable (private)"), ["power-read"])
        self.assertEqual(diagnoses("Flight progress check failed (stalled) private"), ["flight-stalled"])
        self.assertEqual(diagnoses("Suspend reply timed out"), ["deadline", "suspend-deadline"])
        text = ("Console session library exited 38s\nConsole session private failed 7s\n"
                "Console session play failed 81s\nConsole session play failed 77s private\n"
                "Console check +11.1s  Shutdown prompt\nConsole check +13.3s  Shutdown close")
        self.assertEqual(list(checkpoints(text)), ["Session library exited in 38 s", "Session play failed in 81 s",
                                                    "Desktop 11 s Shutdown prompt", "Desktop 13 s Shutdown close"])

    def test_untrusted_console(self):
        for sample in ("", "TELEOS_GAME []", 'TELEOS_GAME {"x":1,"x":2}', "TELEOS_GAME {}\nTELEOS_GAME {}",
                       "TELEOS_GAME {}\n" + WARNING, "TELEOS_CONSOLE {}"):
            with self.assertRaises(ValueError):
                structured(sample, "TELEOS_GAME")

    def test_combined_windows_requires_both_sessions_and_the_original_checks(self):
        sample = dict(target="windows-arm64", id="teleos.comet-run", softwareOutput=True,
                      runtime=dict(arch="arm64", electron=MATRIX["electron"]),
                      nativePower="hidden", relayTurns=6, sessions=["play", "library"], schedule="split")
        for key in ("temporaryRoot", "isolated", "saveData", "compatibility", "galleryTrust", "resume", "shutdown",
                    "liveFlight", "coreAccess", "theme", "orbit", "music", "localInstall", "linkedUpdate",
                    "channelMarkers", "padInstalls", "pinnedUpdates", "virtualControllers", "switchProfiles",
                    "ownedUpdates"):
            sample[key] = True
        library = "Console session library exited 36s\n"
        play = "Console session play exited 37s\n"
        def verify(doc, combined=True, steps=None):
            if steps is None:
                steps = library + play if combined and doc["target"].startswith("windows-") else ""
            console(steps + "TELEOS_CONSOLE " + json.dumps(doc), doc["target"], combined)
        verify(sample)
        verify(dict(sample, target="windows-x64", nativePower="available",
                    runtime=dict(arch="x64", electron=MATRIX["electron"])))
        for steps in ("", library, play, play + library, library + play + play, library * 2,
                      library + play.replace("exited", "failed"), library.replace("36", "91") + play,
                      library + play.replace("37", "99"), library + play.replace("37s", "37s extra")):
            with self.assertRaises(ValueError):
                verify(sample, steps=steps)
        for change in (dict(schedule=None), dict(schedule="parallel"), dict(sessions=None),
                       dict(sessions=["library"]), dict(sessions=["play", "play"]), dict(target="windows-x64"),
                       dict(nativePower="off"), dict(virtualControllers=False), dict(shutdown=False),
                       dict(saveData=False), dict(padInstalls=False), dict(coreAccess=False), dict(relayTurns=0)):
            with self.assertRaises(ValueError):
                verify({**sample, **change})
        with self.assertRaises(ValueError):
            verify(sample, False)
        del sample["sessions"]
        with self.assertRaises(ValueError):
            verify(sample, False)
        del sample["schedule"]
        with self.assertRaises(ValueError):
            verify(sample)
        verify(sample, False)
        for key in ("theme", "music"):
            with self.assertRaises(ValueError):
                verify({**sample, key: False}, False)
        verify({**sample, "target": "linux-arm64"})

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
