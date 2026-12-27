"""Reduce local runner output to closed, reviewable proposals for Platform."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re

from archives import MATRIX, ROOT
from check_environment import require
from readiness_install import verify_trials
from contract.readiness.v1 import evidence as ev
from contract.safety import regular_file, unique

WARNING = "Graphics process exited unexpectedly during a desktop check."
# A requirement identifier in a test title alone never earns credit. These narrow
# claims require the complete suite and the named tests, then human review.
SUITE = """CART-01 CART-02 CART-03 CART-04 CART-05
PAD-04 PAD-05 PAD-06 PAD-07 PAD-08 PAD-09 PAD-11 PAD-12 PAD-14 PAD-17 PAD-18
HOST-07 HOST-08 MENU-06 MENU-09 PHOTO-03 STAT-01 STAT-02
SHOP-01 SHOP-02 SHOP-03 SHOP-04 SHOP-12 SHOP-13 SHOP-15
UPD-01 UPD-04 UPD-05 UPD-06 UPD-07 UPD-08 UPD-09 UPD-10
S01 S03 S04 S05 S07 S08 S09 S12 S13 S14 S15 S16""".split()
# These are rerun observations from a complete current desktop trace. Do not
# derive them by importing legacy strings, V/E status, or arbitrary attachments.
DESKTOP = """HOME-04 HOME-08 HOME-10 HOME-11 HOME-12 HOME-13
MENU-05 MENU-07 HOST-04 HOST-05 LOG-01 LOG-02
CART-06 CART-07 PAD-13 PAD-15 PAD-16 PHOTO-01 PHOTO-02 PHOTO-04
SHOP-05 SHOP-06 SHOP-09 SHOP-10 SHOP-11 SHOP-14 SHOP-16 STAT-03
WEB-01 WEB-02 WEB-03 WEB-04 WEB-05 WEB-06 WEB-07 WEB-08""".split()
BOTH = "P01 P02 P03 P04 S02 S06 S10 S11 S17 S18 CHECK-01 HOME-01.focus SHOP-08.access".split()
HELPERS = "SETUP-04 PAD-01 PAD-02 PAD-03 PAD-10 HOST-06 HOME-07 SHOP-07 SHOP-08 UPD-02 UPD-03".split()

# For these cross-checks require a targeted test AND an observation in both
# freshly collected desktop traces. Never infer UI behavior from a test label.
PAIRED = {
    "CART-08": "playtest command uses the exact open or closed profile without opening a game",
    "PHOTO-05": "cancel an eight-filter preview without creating a copy or changing the original",
    "HOME-02": "all eight orders keep the twentieth shortcut separate from the footer",
    "HOME-03": "open only a visible update count",
    "HOME-05": "keyboard activation accepts one reply from the requested Home view",
    "HOME-06": "reproduce the recorded Home, Gallery and Discover wheel decisions",
    "HOME-09": "eight stable library orders preserve the shelf on ties",
    "MENU-01": "volume, restore and toggles respect defaults, bounds and persistence",
    "MENU-02": "separate the current build from the Mac release log",
    "MENU-08": "gameplay, global mute and lost focus cancel pending fades synchronously",
    "HOST-01": "initial window size respects the work area, aspect and minimums",
    "HOST-02": "settle delayed, refused, interrupted and superseded display requests from actual window state",
    "HOST-03": "coalesce scale and removal, restore normal bounds and reflow after wake",
}


def verify_pair_tests(names):
    for key, title in PAIRED.items():
        require(any(name.startswith(key + " " + title) for name in names))


def checkout_tests(text):
    # The ordinary unit suite covers the file tree, not an actual Git update.
    # Require real disposable repositories, interrupted activation and the
    # separate contributor opt-in checks with the native channel service.
    count, _ = check_tests(text, False)
    names = [re.sub(r"^(?:✔ |ok [0-9]+ - )", "", line) for line in text.splitlines()
             if re.match(r"^(?:✔ |ok [0-9]+ - )", line)]
    for title in ("UPD-11 tracked edits", "UPD-11 a locally diverged history",
                  "UPD-11 exact fast-forward", "UPD-11 interrupt after recording recovery",
                  "AGENT-01 an untouched checkout", "AGENT-01 an unignored, linked",
                  "AGENT-02 an independent checkpoint root", "AGENT-03 website review is opt-in"):
        require(any(name.startswith(title) for name in names))
    return count


def structured(text, tag):
    lines = [line for line in text.splitlines() if line.startswith("TELEOS_")]
    require(len(lines) == 1 and lines[0].startswith(tag + " ") and len(lines[0]) <= 65536)
    result = json.loads(lines[0][len(tag)+1:], object_pairs_hook=unique)
    require(type(result) is dict and WARNING not in text.splitlines())
    return result


def verify_build_tests(names):
    for expected in ("BUILD-02 default offline selection launches Comet Run with portable pilots, Gallery and both controllers",
                     "build all six Signal Bench payloads offline, check every selected byte and preserve altered output"):
        if not any(name == expected or name.startswith(expected + " (") for name in names):
            raise ValueError("Missing required offline build check")


def check_tests(text, full):
    counts = {}
    for name in ("tests", "pass", "fail", "cancelled", "skipped", "todo"):
        values = re.findall(r"^(?:ℹ|#) " + name + r" ([0-9]+)$", text, re.M)
        require(len(values) == 1)
        counts[name] = int(values[0])
    require(counts["tests"] == counts["pass"] > 0 and not any(
        counts[key] for key in ("fail", "cancelled", "skipped", "todo")))
    names = [line for line in text.splitlines() if re.match(r"^(?:✔ |ok [0-9]+ - )", line)]
    require(len(names) == counts["pass"])
    if full:
        require(any("S03 managed pilot survives launcher teardown without crossing library boundaries" in name
                    for name in names))
        titles = [re.sub(r"^(?:✔ |ok [0-9]+ - )", "", name) for name in names]
        verify_pair_tests(titles)
        verify_build_tests(titles)
        verify_trials(titles)
        for sentinel in ("200 handoffs", "exact frozen packages", "both entry points", "cold reopen",
                         "CART-08 a standalone preview only marks a game in its own existing library",
                         "PHOTO-05 eight distinct filters", "PHOTO-05 compare disables save",
                         "atomic publication preserves earlier files and refuses replacement or changed sources",
                         "BUILD-03 verify a local record without changing portable output or opening a library",
                         "BUILD-03 relocated previews keep persistent data outside the app",
                         "AGENT-02 Harbor Lights becomes a real editable",
                         "AGENT-03 a new mapping and separate shop do not subscribe",
                         "SHOP-08 lift dark text and accents against the scrim",
                         "HOST-02 interruptions during dialog dismissal invalidate the result",
                         "HOST-02 keep a game key paired with its release across a display change",
                         "UPD-04 bind a root game to the selected source and exact Git tree",
                         "UPD-04 bind a root mapping to the selected source and exact Git tree",
                         "UPD-04, UPD-08 verify both branch and inspected revision against the selected source",
                         "UPD-04 shared folders use natural version order",
                         "UPD-04, UPD-09 controller edits fail closed",
                         "UPD-04 skip bundled and unlinked packages",
                         "UPD-04 a Git folder, file or empty marker blocks fallback to the declared upstream",
                         "immutable Mac pilot", "no replacement", "controller inspection",
                         "HOME-07 reproduce desktop and first-player priority",
                         "P01 preview is read only", "SHOP-17 validate a local selection with spaces offline",
                         "SHOP-17 reject case aliases", "SHOP-17 mark remote sources unchecked"):
            require(any(sentinel in name for name in names))
        for key in ("P01", "P02", "P03", "P04", *("S%02d" % i for i in range(1, 19))):
            require(any(re.search(r"\b" + key + r"\b", s) for s in names))
    return counts["pass"], {key for key in SUITE if any(key in s for s in names)}


def desktop(text, target, revision, execution, official):
    # Read exactly the just-completed invocation, never the most recent directory.
    matches = re.findall(r"^Review [.]local[/\\](desktop-[a-zA-Z0-9]{6})[/\\]result.json locally before sharing[.]$",
                         text, re.M)
    require(len(matches) == 1)
    folder = ROOT / ".local" / matches[0]
    require(folder.resolve() == folder)
    legacy = ev.decode(regular_file(folder / "result.json", 128 * 1024))
    signal = ev.decode(regular_file(folder / "checks.json", 4096))
    require(legacy["format"] == 1 and legacy["target"] == target == signal["target"]
            and legacy["revision"] == revision and execution == legacy["execution"]
            and legacy["arch"] == signal["arch"] == target.split("-")[1]
            and signal["electron"] == MATRIX["electron"] and signal["official"] is official
            and signal["managed"] is official and signal["signal"] is not official)
    for name in ("saveData", "compatibility", "homeFocus", "shopFocus", "coreAccess",
                 "bridge", "resume", "offline", "setup"):
        require(signal[name] is True)
    for name in ("gpuExit", "webgl", "media"):
        require(type(signal[name]) is bool)
    obs = {row["id"]: row["status"] for row in legacy["observations"]}
    require(len(obs) == len(legacy["observations"]) and (set(DESKTOP) | set(PAIRED)) <= obs.keys())
    if official:
        require({"BUILD-05", "BUILD-06"} <= obs.keys())
    base = "partial" if execution == "native" else execution
    for key, state in obs.items():
        require(state == base or key == "WEB-09" and state == "blocked")
    blocked = signal["gpuExit"] or not signal["webgl"] or not signal["media"]
    require((obs["WEB-09"] == "blocked") == blocked)
    return signal


def windows_sessions(text):
    # The launcher enforces the precise deadline on each child. Cross-check
    # its exits separately from the merged payload before granting SETUP-04.
    rows = [line for line in text.splitlines() if line.startswith("Console session ")]
    if len(rows) == 2:
        for row, name in zip(rows, ("library", "play")):
            match = re.fullmatch("Console session " + name + r" exited ([0-9]{1,2})s", row)
            if not match or int(match[1]) > 90:
                break
        else:
            return
    raise ValueError("Incomplete Windows session exits")


def console(text, target, combination):
    row = structured(text, "TELEOS_CONSOLE")
    require(row["target"] == target and row["id"] == "teleos.comet-run")
    if combination and target.startswith("windows-"):
        windows_sessions(text)
        require(row.get("sessions") == ["play", "library"] and row.get("schedule") == "split")
    else:
        require("sessions" not in row and "schedule" not in row)
    require(type(row["softwareOutput"]) is bool and (target.startswith("macos-") or row["softwareOutput"]))
    require(row["runtime"] == {"arch": target.split("-")[1], "electron": MATRIX["electron"]})
    for name in ("temporaryRoot", "isolated", "saveData", "compatibility", "galleryTrust", "resume", "shutdown",
                 "liveFlight", "coreAccess", "theme", "music"):
        require(row[name] is True)
    if combination:
        for name in ("orbit", "localInstall", "linkedUpdate", "channelMarkers",
                     "padInstalls", "pinnedUpdates", "virtualControllers", "switchProfiles", "ownedUpdates"):
            require(row[name] is True)
        require(row["nativePower"] in ("available", "hidden") and row["relayTurns"] == 6)


class Evidence:
    def __init__(self, target, revision, mode, environment, hosted):
        policy, fingerprint = ev.load_policy()
        self.policy, self.fingerprint = policy, fingerprint
        self.scope = ev.scope(policy, target)
        self.entries = {}
        self.limits = {"synthetic", "no-devices"}
        if mode == "virtualized":
            self.limits.add("virtual")
        if target.startswith("macos"):
            self.limits.add("development")
        if hosted and target == "windows-x64":
            self.limits.add("server")
        if environment["backend"] == "xvfb":
            self.limits.add("xvfb")
        environment = dict(environment)
        image = environment.pop("image", ev.IMAGES.get(target)) if hosted else "local"
        self.doc = dict(format=2, type="teleos.evidence", revision=revision, target=target, execution=mode,
                        date=datetime.now(timezone.utc).date().isoformat(), baseline=policy["reference"],
                        fixtures=policy["fixtures"], policy=fingerprint, **environment,
                        image=image, source="actions" if hosted else "local",
                        run=int(os.environ["GITHUB_RUN_ID"]) if hosted else 0)

    def observe(self, ids, method, outcome="passed", reason="ok"):
        for key in ids:
            require(key in self.scope and method in self.scope[key]["evidence"])
            # An independent negative subcheck takes precedence within a run.
            if key not in self.entries or self.entries[key]["outcome"] == "passed":
                self.entries[key] = dict(id=key, outcome=outcome, method=method, reason=reason, risk="none")

    def renderer(self, signals):
        if any(item["gpuExit"] for item in signals):
            self.limits.add("gpu-exit")
            self.observe(["WEB-09", "WEB-09.shader", "WEB-09.video"], "host", "blocked", "gpu-exit")
            return False
        self.observe(["WEB-09"], "host")
        for field, key, limit in (("webgl", "WEB-09.shader", "no-webgl"), ("media", "WEB-09.video", "no-media")):
            if all(item[field] for item in signals):
                self.observe([key], "host")
            else:
                self.limits.add(limit)
                self.observe([key], "host", "blocked", "unavailable")
        return True

    def finish(self):
        self.doc.update(limitations=sorted(self.limits),
                        observations=[self.entries[key] for key in sorted(self.entries)])
        ev.validate(self.doc, self.policy, self.fingerprint)
        raw = (json.dumps(self.doc, ensure_ascii=True, sort_keys=True, separators=(",", ":")) + "\n").encode()
        ev.validate(ev.decode(raw), self.policy, self.fingerprint)
        return raw
