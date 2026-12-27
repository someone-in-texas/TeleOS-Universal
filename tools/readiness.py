"""Local and hosted verification on one matching desktop. Run in a clean, disposable clone."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import MATRIX, ROOT
from resources import verify, VENDOR
from check_environment import environment, require, volumes, writable_ntfs

verify()
sys.path.insert(0, str(VENDOR))
from contract.readiness.v1 import evidence as ev
from contract.safety import export_directory, regular_file
from readiness_inputs import stage, preview
from readiness_install import audit_source
from readiness_results import (BOTH, DESKTOP, HELPERS, PAIRED, Evidence, WARNING, check_tests,
                               checkout_tests, console, desktop, structured)

QUICK = ("targets", "locked", "recorded", "settings", "saves", "native-check", "native-report",
         "exchange", "save-location", "channels", "readiness", "compatibility", "combined-console")
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm")
PYTHON = [sys.executable, "-I", "-B"]


def diagnoses(output):
    # No matched text, file names or compiler output crosses this boundary.
    signatures = {
        "chromium-sandbox": ("No usable sandbox", "SUID sandbox", "Failed to move to new namespace"),
        "display": ("Missing X server", "cannot open display", "Unable to open X display"),
        "shared-library": ("error while loading shared libraries", "Library not loaded:"),
        "network": ("ETIMEDOUT", "ENOTFOUND", "ECONNRESET", "EAI_AGAIN", "HTTP Error 50",
                    "Connection reset", "Remote end closed", "IncompleteRead", "incomplete public input"),
        "session-exits": ("Incomplete Windows session exits",),
        "missing-cmake": ("No such file or directory: 'cmake'", "CMake is required to build the controller helper"),
        "build-check-missing": ("Missing required offline build check",),
        "input-unavailable": ("public input unavailable (HTTP", "HTTP Error 4", "HTTP Error 5"),
        "input-integrity": ("public file differs from pin", "wrong SDL digest", "unapproved bundle manifest",
                            "unexpected encoding", "public input too large", "unexpected release host"),
        "dependency-lock": ("EINTEGRITY", "out of sync", "integrity checksum failed"),
        "volume": ("ENOSPC", "No space left on device", "ERROR_DISK_FULL"),
        "path-length": ("ENAMETOOLONG", "File name too long", "path too long"),
        "access": ("EPERM", "EACCES", "Permission denied", "Access is denied"),
        "compilation": ("CMake Error", "error C", "fatal error:", "error LNK"),
        "deadline": ("timed out", "TimeoutError", "ETIMEDOUT", "public input deadline exceeded"),
        "preview-console": ("Console smoke test timed out", "Console smoke test exited with status"),
        "preview-badge": ("Preview badge refusal timed out", "temporary profile from the badge command"),
        "preview-badge-status": ("unexpected preview badge exit status",),
        "preview-badge-write": ("unexpected preview badge write",),
        "preview-receipt": ("missing console result", "excessive preview output", "unexpected profile after exit"),
        "graphics": (WARNING, "GPU process exited", "GPU process isn't usable"),
        "desktop-probe": ("Check failed.", "Unexpected native check output"),
        "home-start": ("Desktop check failed: Home did not start",),
        **{"home-" + key: ("[waiting for " + key + "]",) for key in ("page", "toolbar", "renderer")},
        "power-read": ("Desktop check failed: Power reading unavailable",),
        "power-timeout": ("Power reading unavailable (timeout)",),
        "power-launch": ("Power reading unavailable (launch)",),
        "power-exit": ("Power reading unavailable (exit)",),
        "power-signal": ("Power reading unavailable (signal)",),
        "power-stderr": ("Power reading unavailable (stderr)",),
        "power-size": ("Power reading unavailable (size)",),
        "power-format": ("Power reading unavailable (format)",),
        **{"reader-" + stage: ("Reader check failed (" + stage + ")",)
           for stage in ("guard", "guard-timeout", "navigation", "navigation-timeout", "preload",
                         "renderer", "detached", "interaction")},
        **{"filter-" + stage: ("Filter check failed (" + stage + ")",)
           for stage in ("selection", "input", "worker", "preview", "strip")},
        **{"gallery-" + stage: ("Gallery check failed (" + stage + ")",)
           for stage in ("selection", "worker", "index", "count", "thumbnails", "photo")},
        **{"guest-" + stage: ("Controller check did not reach guest " + stage,)
           for stage in ("ready", "press", "hint", "release", "reset")},
        "guest-handoff": ("Expected a live guest hint after the fourth seat left",),
        **{"controller-close-" + stage: ("Controller shutdown check failed (" + stage + ")",)
           for stage in ("partial", "protocol", "exit", "timeout", "reader")},
        "guest-frame": ("Missing expected renderer state in playerHint", "Renderer check timed out in playerHint"),
        "cleanup": ("Desktop cleanup also failed",),
        "gallery-frame": ("Missing expected renderer state in albumFrame", "Renderer check timed out in albumFrame"),
        "filter-frame": ("Missing expected renderer state in filterFrame", "Renderer check timed out in filterFrame"),
        "flight-stalled": ("Flight progress check failed (stalled)",),
        "flight-clock": ("Flight progress check failed (clock)",),
        "flight-view": ("Flight progress check failed (view)",),
        "flight-renderer": ("Renderer check timed out in firstSecondFlown",),
        "window-deadline": ("Native smoke test timed out",),
        "suspend-deadline": ("Suspend reply timed out",),
        "close-deadline": ("Close reply timed out",),
        "game-start": ("Game loading timed out",),
        "renderer-time": ("Renderer check timed out in ",),
        "renderer-retire": ("Game renderer did not retire", "Renderer did not retire"),
        "settings-layout": ("function setupFits()", "Check location: src/checks/settings.cjs:"),
        "reader-layout": ("Missing reader layout at ",),
        "guided-check": ("Check location: src/checks/compatibility.cjs:",),
        "gallery-layout": ("Check location: src/checks/gallery.cjs:",),
        "console-flow": ("Check location: src/checks/console.cjs:",),
        "runtime-during-tests": ("Unit tests installed the desktop runtime",),
        "runtime-cache": ("expected the tested Electron archive",),
        "runtime-output": ("Missing or incomplete smoke result", "Runtime output stayed open"),
        "profile-cleanup": ("EBUSY", "ENOTEMPTY"),
        "runtime-storage": ("To diagnose locally run node tools/run.cjs --smoke --storage",),
        "runtime-game": ("To diagnose locally run node tools/run.cjs --smoke --play",),
        "runtime-home": ("To diagnose locally run node tools/run.cjs --smoke --console",),
        "missing": ("ENOENT", "FileNotFoundError"),
        "unsupported": ("ENOTSUP", "ENOSYS"),
    }
    return [name for name, terms in signatures.items() if any(term in output for term in terms)]


def checkpoints(output):
    from check_preview import CHECKS
    active, failed = set(), set()
    for state, file, line in re.findall(r"^Test marker (start|end|fail) ([1-9]\d{0,2}) ([1-9]\d{0,3})$",
                                        output, re.M | re.ASCII):
        marker = int(file), int(line)
        if state == "start":
            active.add(marker)
        else:
            active.discard(marker)
            if state == "fail":
                failed.add(marker)
    for label, items in (("Failed", failed), ("Unfinished", active)):
        for number, line in sorted(items)[:16]:
            yield f"{label} unit group {number} line {line}"
    # Diagnostics refer only to checked-in sources, never to the local root.
    frames = re.findall(r"\bsrc/([a-z0-9/-]+[.]cjs):([1-9][0-9]{0,3}):[0-9]{1,5}\b", output)
    if frames:
        sources = sorted(p.relative_to(ROOT / "src").as_posix() for p in (ROOT / "src").rglob("*.cjs"))
        for name, line in frames[:6]:
            if name in sources:
                yield f"Application group {sources.index(name) + 1} line {int(line)}"
    for part, status, seconds in re.findall(r"^Console session (play|library) (exited|failed) ([0-9]{1,3})s$",
                                            output, re.M)[-2:]:
        yield f"Session {part} {status} in {int(seconds)} s"
    stages = CHECKS | {"Load game", "First frame and boundaries", "Home and media",
                       "Game API and scheduling", "Close and recovery", "Input and reload",
                       "Source log", "Compiled log", "Graphics and video", "Network rules and files",
                       "Quick Race", "Frame timing",
                       "High resolution resize", "Campaign", "Reopen and replay", "Close windows"}
    for seconds, stage in re.findall(r"(?:^Console check \+|Last stage at \+)([0-9]{1,3})\.[0-9]s"
                                     r"(?:  | was )([a-zA-Z, ]{1,40})(?:[.]|$)", output, re.M)[-26:]:
        if stage in stages:
            yield f"Desktop {int(seconds)} s {stage}"
    for stage, seconds in re.findall(r"\. ([A-Za-z, ]{1,40}) started at \+([0-9]{1,3})\.[0-9]s\.", output)[-1:]:
        if stage in CHECKS:
            yield f"Package {int(seconds)} s {stage}"
    for zoom, state in re.findall(r"Missing reader layout at (1|1\.5|2|3) (wide|empty|narrow)\b", output)[:1]:
        yield f"Reader {zoom}x {state}"


def explain(output):
    for hint in diagnoses(output):
        print("Failure category", hint, flush=True)
    for message in checkpoints(output):
        print(message, flush=True)


def revision():
    code = "console.log(require('./tools/native-check.cjs').revision(process.cwd()))"
    value = subprocess.check_output(["node", "-e", code], cwd=ROOT, timeout=30,
                                    stderr=subprocess.PIPE).decode().strip()
    require(ev.sha(value))
    if os.environ.get("GITHUB_ACTIONS") == "true":
        require(value == os.environ.get("GITHUB_SHA"))
    return value


def local_folder(folder):
    folder.mkdir(mode=0o700, exist_ok=True)
    export_directory(folder)
    return folder


def raw_env(temp):
    env = dict(os.environ)
    for key in list(env):
        if key.startswith(("GITHUB_", "ACTIONS_")) or key.upper() in (
                "GH_TOKEN", "GH_ENTERPRISE_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN", "SSH_AUTH_SOCK"):
            del env[key]
    return dict(env, TMPDIR=str(temp), TEMP=str(temp), TMP=str(temp), NO_COLOR="1", CI="true",
                npm_config_audit="false", npm_config_fund="false", npm_config_update_notifier="false",
                GIT_TERMINAL_PROMPT="0", GH_PROMPT_DISABLED="1", PYTHONDONTWRITEBYTECODE="1")


def validate_output(folder, file, docs, target, commit):
    export_directory(folder)
    require([p.name for p in folder.iterdir()] == [file])
    data = regular_file(folder / file, 128 * 1024)
    if docs:
        doc = ev.decode(data)
        ev.validate(doc, *ev.load_policy())
        require(doc["revision"] == commit and doc["target"] == target)
    else:
        require(file == "pilot.json" and len(data) == 644)
        code = "require('./tools/exchange.cjs').receive(process.argv[1],Number(process.argv[2]))"
        subprocess.run(["node", "-e", code, str(folder), str(target)], cwd=ROOT, stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, check=True, timeout=20)
    return data


def publish_local(output, filename, data):
    # Only a new directory and a single explicitly named file. Never glob a runner's home.
    local_folder(output.parent)
    output.mkdir(mode=0o700)
    with (output / filename).open("xb") as stream:
        stream.write(data)


class Run:
    def __init__(self, args):
        self.args = args
        self.target = args.target
        self.row = next(t for t in MATRIX["targets"] if t["id"] == self.target)
        self.hosted = os.environ.get("GITHUB_ACTIONS") == "true"
        self.commit = revision()
        self.local = local_folder(ROOT / ".local")
        self.temp = local_folder(self.local / "tmp")
        self.logs = Path(tempfile.mkdtemp(dir=self.local, prefix="readiness-"))
        self.env = raw_env(self.temp)
        self.number = 0
        self.problem = None
        self.signals = []
        self.stage = "environment"
        facts = environment(self.row, self.execute, self.hosted)
        if self.hosted:
            require(args.execution == "virtualized" and self.target in ev.PRIMARY)
            if self.row["platform"] == "linux":
                images = ev.IMAGES if args.suite == "consume" else ev.DESKTOP_IMAGES
                require(facts["image"] == images[self.target])
        if self.target.startswith("windows-"):
            folders = [ROOT, ROOT / "tests/fixtures", ROOT / "vendor/contract/saves/v1/fixtures", self.temp,
                       self.logs, local_folder(ROOT / "out")]
            require(volumes(folders))
            print("Verified NTFS and named streams on checkout, fixtures, helpers and channel scratch.", flush=True)
        self.evidence = Evidence(self.target, self.commit, args.execution, facts, self.hosted)
        self.processes = self.evidence.doc["processes"]
        self.observe = self.evidence.observe
        self.suite = set()
        self.helpers = {}
        print(self.target, args.execution, facts["backend"], self.commit, flush=True)

    def execute(self, command, timeout=900):
        self.number += 1
        logfile = self.logs / (str(self.number) + "-" + self.stage + ".log")
        try:
            with logfile.open("xb") as out:
                result = subprocess.run(command, cwd=ROOT, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                        env=self.env, timeout=timeout)
        except subprocess.TimeoutExpired:
            with logfile.open("rb") as stream:
                explain(stream.read(8 * 1024**2).decode("utf-8", "replace").replace("\r\n", "\n"))
            raise
        require(logfile.stat().st_size <= 8 * 1024**2)
        output = logfile.read_bytes().decode("utf-8", errors="replace").replace("\r\n", "\n")
        interrupted = WARNING in output
        if interrupted:
            self.evidence.limits.add("gpu-exit")
            self.observe(["WEB-09"], "host", "blocked", "gpu-exit")
            if not result.returncode:
                explain(output)
                raise ValueError("graphics interruption")
        if result.returncode:
            # Only literal test IDs and known stage names can enter the Actions log.
            failing = set(re.findall(r"^(?:✖ |not ok [0-9]+ - )([A-Z]+-[0-9]{2}|[PS][0-9]{2})\b", output, re.M))
            explain(output)
            for key in sorted(failing & self.evidence.scope.keys()):
                print("Failed test", key, flush=True)
                method = self.evidence.scope[key]["evidence"][0]
                self.observe([key], method, "failed", "assertion")
            raise subprocess.CalledProcessError(result.returncode, command)
        return output

    def check(self, name, fn, key, method):
        self.stage = name
        start = time.monotonic()
        print("Running", name, flush=True)
        try:
            fn()
        except (Exception, SystemExit) as error:
            explain(str(error))
            reason = "timeout" if isinstance(error, subprocess.TimeoutExpired) else "assertion"
            self.observe([key], method, "failed", reason)
            self.problem = name
            print("Failed", name, reason, flush=True)
            if not self.hosted:
                import traceback
                with (self.logs / (name + "-error.log")).open("x") as stream:
                    traceback.print_exc(file=stream)
            return False
        print("Passed", name, int(time.monotonic() - start), "s", flush=True)
        return True

    def setup(self):
        require(NPM and ROOT == Path.cwd())
        if sys.platform == "win32":
            cpu = self.execute(["py", "-3", "-I", "-c",
                                "import platform; print(platform.machine().lower())"])
            from check_environment import arch
            require(arch(cpu.strip()) == self.row["arch"])
        self.execute([NPM, "ci", "--ignore-scripts", "--no-audit", "--no-fund"], 300)
        self.execute([NPM, "run", "targets"], 60)
        self.execute([*PYTHON, "tools/resources.py", "validate"], 60)
        require(revision() == self.commit)

    def tests(self):
        full = self.args.suite == "full"
        command = [NPM, "test"] if full else ["node", "--test", *("tests/" + x + ".test.cjs" for x in QUICK)]
        if full and sys.platform == "win32":
            # Same full glob, same 900 s limit. Use both standard runner CPUs.
            # Invoke Node directly so timeout termination reaches the test
            # runner instead of just the enclosing npm.cmd process.
            manifest = json.loads((ROOT / "package.json").read_bytes())
            require(manifest["scripts"]["test"] == 'node --test "tests/*.test.cjs"')
            command = ["node", "--test", "--test-concurrency=2", "--test-reporter=spec",
                       "--test-reporter-destination=stdout", "--test-reporter=./tools/test-progress.cjs",
                       "--test-reporter-destination=stderr", "tests/*.test.cjs"]
        result = self.execute(command)
        count, observed = check_tests(result, full)
        # Unit tests must not install a runtime outside the launcher's verified
        # checkout cache. The source and packaged checks use the same ZIP.
        if os.path.lexists(ROOT / "node_modules/electron/path.txt"):
            raise ValueError("Unit tests installed the desktop runtime")
        print("Validated", count, "checks with no failed, skipped or incomplete tests.", flush=True)
        if full:
            self.suite = observed
            self.observe(observed, "suite")
            self.observe(["SHOP-17"], "suite")
        else:
            self.observe(["S01", "S12"], "suite")

    def launch(self):
        self.execute([NPM, "run", "build", "--", self.target])
        smoke = self.execute([NPM, "run", "smoke", "--", "--built", self.target], 300)
        row = structured(smoke, "TELEOS_SMOKE")
        require(row["target"] == self.target and row["runtime"] == MATRIX["electron"] and row["replies"] == 2
                and row["persistent"] is False and row["nodeAbsent"] is True and row["popupDenied"] is True
                and row["geolocation"] == "denied")
        self.processes["electron"] = {"version": row["runtime"], "arch": self.row["arch"]}
        self.observe(["BUILD-01"], "host")

    def notices(self):
        count = audit_source(ROOT)
        self.execute([*PYTHON, "vendor/contract/readiness/v1/links.py"], 60)
        print("Checked", count, "tracked paths, source notices and setup instructions.", flush=True)

    def player_setup(self):
        # setup() installed the locked dependencies without lifecycle scripts.
        # Run the exact command in the player guide without any helper flags.
        library = ROOT / ".local/console-v1"
        require(not os.path.lexists(library))
        text = self.execute([NPM, "run", "console:smoke"], 300)
        console(text, self.target, False)
        require(not os.path.lexists(library) and revision() == self.commit)

    def trace(self, official):
        args = [] if official else ["--bundle", "bench"]
        def invoke(mode):
            return self.execute([NPM, "run", "desktop:check", "--", "--" + mode, self.target, *args], 1050)
        require("Planned commands only." in invoke("plan"))
        result = desktop(invoke(self.args.execution), self.target, self.commit, self.args.execution, official)
        self.signals.append(result)
        if official:
            self.observe(["BUILD-05", "BUILD-06"], "host")
        require(self.evidence.renderer(self.signals))

    def build_helper(self, name):
        command = [*PYTHON, "tools/" + name + ".py"]
        if name == "pads":
            if not shutil.which("cmake", path=self.env.get("PATH")):
                raise ValueError("CMake is required to build the controller helper")
            command += ["virtual"]
        # Build messages may include compiler paths. Keep only the local build ID.
        log = self.logs / (name + "-compiler.log")
        with log.open("xb") as stderr:
            result = subprocess.run(command, stdout=subprocess.PIPE, stderr=stderr, cwd=ROOT,
                                    env=self.env, timeout=1900)
        if result.returncode:
            with log.open("rb") as stderr:
                explain(stderr.read(8 * 1024**2).decode("utf-8", "replace"))
            result.check_returncode()
        value = result.stdout.decode("ascii").strip()
        require(ev.sha(value, 64))
        self.execute(["node", "tools/check-" + name + ".cjs", value], 150)
        self.helpers[name] = value
        if name == "pads":
            version = json.loads((ROOT / "reference/sdl.json").read_bytes())["version"]
            self.processes["helper"] = {"version": version, "arch": self.row["arch"]}
        if name == "channels" and sys.platform == "win32":
            require(volumes([self.temp]))
            self.observe(["SETUP-03"], "install")

    def console(self, selected):
        all_helpers = len(selected) == 3
        options = ["--bundle", "official"]
        if all_helpers:
            options += ["--orbit", "--linked"]
            self.execute([NPM, "run", "build", "--", self.target, *options])
            if self.target.startswith("windows-"):
                print("Checking library then play with all three helpers in both sessions", flush=True)
                options.append("--split-console")
        for key in selected:
            options.extend(["--virtual-controllers" if key == "pads" else "--" + key, self.helpers[key]])
        output = self.execute([NPM, "run", "console:smoke", "--", *options, self.target], 240)
        console(output, self.target, all_helpers)
        if "Windows helper entered the library within 90 s. Total limit is 120 s." in output.splitlines():
            print("Helper completed using the 120 s library limit", flush=True)
        if all_helpers and self.target.startswith("windows-"):
            for line in checkpoints(output):
                if line.startswith("Session "):
                    print(line, flush=True)

    def package(self):
        console(preview(self.row, self.execute), self.target, False)
        self.observe(["SETUP-02"], "host")

    def checkouts(self):
        from check_environment import arch
        executable = shutil.which("git.exe" if sys.platform == "win32" else "git")
        require(executable)
        binary = Path(executable).resolve(strict=True)
        require(ROOT not in binary.parents and binary.is_file())
        options = self.execute([str(binary), "--version", "--build-options"], 30)
        cpu = re.findall(r"^cpu: ([a-zA-Z0-9_]+)$", options, re.M)
        require(len(cpu) == 1)
        if arch(cpu[0]) != self.row["arch"]:
            self.observe(["AGENT-01", "AGENT-02", "AGENT-03", "UPD-11"], "suite", "blocked", "architecture")
            raise ValueError("Git requires a matching CPU")
        output = self.execute(["node", "tests/checkouts.cjs", str(binary), "--channels", self.helpers["channels"]])
        count = checkout_tests(output)
        print("Verified", count, "disposable repository tests with native Git.", flush=True)
        self.observe(["AGENT-01", "UPD-11"], "suite")

    def exchange(self, consume):
        # The transfer executable checks exact pilot bytes before reading anything from disk.
        mode = "consume" if consume else "produce"
        self.execute(["node", "tools/exchange.cjs", mode, self.target], 120)
        if not consume or self.target == "linux-x64":
            name = "return" if consume else "outgoing"
            slot = 6 if consume else dict(zip(ev.PRIMARY, (1, 3, 4, 5)))[self.target]
            data = validate_output(self.local / name, "pilot.json", False, slot, self.commit)
            publish_local(ROOT / "out/transfer", "pilot.json", data)
        if consume:
            self.observe(["S12.exchange"], "exchange")

    def finish(self):
        require(revision() == self.commit)
        if self.problem or self.args.suite == "quick":
            self.evidence.limits.add("partial")
        if not self.processes["electron"]:
            self.evidence.limits.add("no-electron")
        if not self.processes["helper"]:
            self.evidence.limits.add("no-helper")
        raw = self.evidence.finish()
        out = ROOT / "out/evidence"
        publish_local(out, "report.json", raw)
        validate_output(out, "report.json", True, self.target, self.commit)
        print("Validated", len(self.evidence.entries), "observations for independent review.", flush=True)
        for key, obs in sorted(self.evidence.entries.items()):
            if obs["outcome"] != "passed":
                print(key, obs["outcome"], obs["reason"], flush=True)
        return int(self.problem is not None)

    def run(self):
        if not self.hosted:
            print("Private diagnostics in", self.logs.relative_to(ROOT), flush=True)
        require(not os.path.lexists(ROOT / "out/evidence") and not os.path.lexists(ROOT / "out/transfer"))
        if self.args.suite == "consume":
            self.check("recipients", lambda: self.exchange(True), "S12.exchange", "exchange")
            return self.finish()
        if not self.check("locked-setup", self.setup, "BUILD-01", "host"):
            return self.finish()
        passed = self.check("checks", self.tests, "BUILD-02", "suite")
        self.check("sandbox", self.launch, "BUILD-01", "host")
        if self.args.suite == "quick":
            return self.finish()
        notices = self.check("source-notices", self.notices, "AGENT-04", "install")
        setup = self.check("player-setup", self.player_setup, "BUILD-04", "install")
        if self.target in ev.PRIMARY:
            self.check("producer", lambda: self.exchange(False), "S12.exchange", "exchange")
        starter = self.check("signal-bench", lambda: self.trace(False), "SETUP-01", "host")
        if not self.check("pinned-inputs", lambda: stage(self.args.download), "BUILD-02", "suite"):
            return self.finish()
        official = self.check("comet-and-gallery", lambda: self.trace(True), "BUILD-05", "host")
        if starter and official:
            # Require Signal Bench pulses and a cold relaunch of the actual default.
            self.observe(["SETUP-01"], "host")
            self.observe(DESKTOP, "host")
            if passed:
                self.observe(BOTH, "host")
                self.observe(PAIRED, "host")
        keys = ["pads", "power", "channels"]
        ready = True
        for key in keys:
            helper = self.check(key, lambda: self.build_helper(key), "SETUP-04", "host")
            if helper:
                helper = self.check(key + "-console", lambda: self.console([key]), "SETUP-04", "host")
            ready = ready and helper
        if len(self.helpers) == len(keys):
            combined = self.check("combined", lambda: self.console(keys), "SETUP-04", "host")
            if ready and combined:
                self.observe(["SETUP-04"], "host")
                if passed and official:
                    self.observe(HELPERS, "host")
        packaged = self.check("packaged-console", self.package, "SETUP-02", "host")
        # The isolated starter, full official build with helpers, relocated
        # archive and notice checks must all have completed.
        if self.problem is None:
            self.observe(["BUILD-02", "BUILD-03"], "host")
        if "channels" in self.helpers:
            checkouts = self.check("disposable-checkouts", self.checkouts, "UPD-11", "suite")
            if checkouts and passed:
                self.observe(["AGENT-02", "AGENT-03"], "suite")
                # Proposed install evidence needs the complete suite, including
                # consent, failed replacement, slow launch and crash recovery.
                # A unit title or a successful build alone is insufficient.
                if packaged and official and setup and notices and self.problem is None:
                    self.observe(["AGENT-04", "BUILD-04", "UPD-12"], "install")
        return self.finish()


def cli():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("suite", choices=("quick", "full", "consume"))
    parser.add_argument("target", choices=ev.TARGETS[1:])
    parser.add_argument("--execution", choices=("native", "virtualized"), required=True)
    parser.add_argument("--download", action="store_true", help="download the pinned SDL source if it is missing")
    args = parser.parse_args()
    require(ROOT == Path.cwd() and (args.suite == "full" or not args.download))
    require(args.suite != "consume" or args.target in ev.PRIMARY)
    return args


def main():
    args = cli()
    if sys.platform == "win32" and not volumes([ROOT, ROOT / "tests/fixtures"]):
        if os.environ.get("GITHUB_ACTIONS") != "true":
            sys.exit("Blocked. Use a fresh checkout on NTFS with named streams.")
        return move_hosted_checks(args)
    return Run(args).run()


def move_hosted_checks(args):
    """A hosted work volume may be ReFS. Use a new local checkout on verified NTFS."""
    commit = revision()
    try:
        parent = writable_ntfs()
    except ValueError:
        print("Blocked SETUP-03. No writable NTFS scratch with named streams.", flush=True)
        return 1
    print("Original volume unsuitable. Moving isolated checks to verified NTFS.", flush=True)
    with tempfile.TemporaryDirectory(prefix="tos-", dir=parent) as tmp:
        work = Path(tmp).resolve()
        require(volumes([work]))
        for command in (["init", "--quiet"], ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules",
                                              str(ROOT), commit], ["checkout", "--quiet", "--detach", commit]):
            subprocess.run(["git", *command], cwd=work, check=True, capture_output=True, timeout=90)
        if args.suite == "consume":
            for directory in (".local", ".local/incoming"):
                local_folder(work / directory)
            for target, slot in zip(ev.PRIMARY, (1, 3, 4, 5)):
                path = Path(".local/incoming") / ("pilot-" + target)
                data = validate_output(ROOT / path, "pilot.json", False, slot, commit)
                publish_local(work / path, "pilot.json", data)
        require(volumes([work, work / "tests/fixtures"]))
        result = subprocess.run([*PYTHON, "tools/readiness.py", *sys.argv[1:]], cwd=work)
        if args.suite == "full" and (work / "out/transfer").exists():
            slot = 1 if args.target == "windows-x64" else 3
            pilot = validate_output(work / "out/transfer", "pilot.json", False, slot, commit)
            publish_local(ROOT / "out/transfer", "pilot.json", pilot)
        data = validate_output(work / "out/evidence", "report.json", True, args.target, commit)
        publish_local(ROOT / "out/evidence", "report.json", data)
        return result.returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        if os.environ.get("GITHUB_ACTIONS") == "true":
            sys.exit("Verification incomplete. Check checkout, architecture, volumes and required reports.")
        raise
