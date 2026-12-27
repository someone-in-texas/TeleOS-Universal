"""Closed, offline interchange between a runner and a reviewer. No promotion here."""
import datetime
import hashlib
import json
from pathlib import Path
import re

from ...safety import Invalid, check, regular_file, unique

HERE = Path(__file__).resolve().parent
PRIMARY = ("windows-x64", "windows-arm64", "linux-x64", "linux-arm64")
TARGETS = ("mac", *PRIMARY, "macos-x64", "macos-arm64")
ARCHES = ("x64", "arm64")
IMAGES = dict(zip(PRIMARY, ("windows-2025", "windows-11-arm", "ubuntu-24.04", "ubuntu-24.04-arm")))
DESKTOP_IMAGES = {**IMAGES, "linux-x64": "ubuntu-22.04", "linux-arm64": "ubuntu-22.04-arm"}
METHODS = ("manual", "host", "suite", "device", "install", "exchange", "community")
LIMITS = ("virtual", "translated", "synthetic", "no-devices", "no-helper", "xvfb", "server",
          "no-display", "no-webgl", "no-media", "gpu-exit", "no-ntfs", "development", "partial",
          "no-electron", "no-audio", "no-sdl", "no-hardware", "manual", "no-python", "no-node")
REASONS = ("assertion", "timeout", "setup", "interrupted", "missing", "unavailable", "dependency",
           "not-run", "unsupported", "incomplete", "gpu-exit", "sandbox", "permission", "wrong-volume",
           "architecture", "invalid", "reproduction", "translated", "unverified", "network")
RISKS = ("crash", "security", "consent", "access", "data-loss", "replacement", "divergence", "recovery")
VERSION = r"[0-9]{1,6}(?:\.[0-9]{1,6}){1,3}"
VOLUNTEER = {"fullscreen": "HOST-02.screen", "audio": "MENU-08.tone",
             "controller": "PAD-05.input", "reconnect": "PAD-05.reconnect"}


def sha(value, length=40):
    return isinstance(value, str) and len(value) == length and value != "0" * length and bool(
        re.fullmatch("[a-f0-9]+", value))


def fields(obj, names):
    check(isinstance(obj, dict) and obj.keys() == set(names.split()), "missing or unexpected fields")


def choices(values, allowed):
    check(type(values) is list and len(values) <= len(allowed)
          and all(isinstance(x, str) and x in allowed for x in values)
          and len(values) == len(set(values)), "invalid, unknown or repeated selection")


def decode(data, limit=128 * 1024):
    check(type(data) is bytes and 0 < len(data) <= limit, "unexpected report size")
    try:
        doc = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError) as error:
        raise Invalid("malformed report") from error
    check(isinstance(doc, dict), "expected a single report")
    return doc


def load_policy():
    data = regular_file(HERE / "policy.json", unique_link=False)
    return decode(data), hashlib.sha256(data).hexdigest()


def scope(policy, target):
    check(target in TARGETS, "unknown target")
    groups = {"all", "mac" if target == "mac" else "universal"}
    if target.startswith("windows-"):
        groups.add("windows")
    return {key: row for key, row in policy["checks"].items() if row["targets"] in groups}


def identity(doc, policy, fingerprint):
    return (doc["policy"] == fingerprint and doc["baseline"] == policy["reference"]
            and doc["fixtures"] == policy["fixtures"])


def validate(doc, policy, fingerprint, *, historical=False):
    """An old identity can be archived but cannot receive current credit."""
    fields(doc, "format type policy baseline fixtures target revision execution date os image "
                "backend machine processes source run limitations observations")
    check(type(doc["format"]) is int and doc["format"] == 2 and doc["type"] == "teleos.evidence",
          "unknown evidence format")
    check(sha(doc["revision"]) and sha(doc["baseline"]) and sha(doc["fixtures"], 64)
          and sha(doc["policy"], 64), "invalid evidence identity")
    check(historical or identity(doc, policy, fingerprint), "wrong policy, reference or fixtures")
    target, mode, source = doc["target"], doc["execution"], doc["source"]
    rows = scope(policy, target)
    check(mode in ("native", "virtualized", "emulated", "cross-build", "inspection"),
          "unknown execution mode")
    try:
        check(datetime.date.fromisoformat(doc["date"]).isoformat() == doc["date"], "use YYYY-MM-DD")
    except (ValueError, TypeError) as error:
        raise Invalid("invalid date") from error
    check(source in ("local", "actions", "volunteer") and type(doc["run"]) is int, "invalid source")
    os_name = "macos" if target == "mac" else target.split("-")[0]
    fields(doc["os"], "family version")
    version = doc["os"]["version"]
    check(doc["os"]["family"] == os_name and isinstance(version, str) and re.fullmatch(VERSION, version),
          "expected matching OS and numeric version")
    check(doc["machine"] in ARCHES and doc["backend"] in ("xvfb", "x11", "wayland", "windows",
          "macos", "headless", "unknown"), "unknown machine or display")
    check(doc["backend"] in ("unknown", "headless", os_name) or
          os_name == "linux" and doc["backend"] in ("xvfb", "x11", "wayland"), "wrong display")
    limits = doc["limitations"]
    choices(limits, LIMITS)
    if source == "actions":
        check(0 < doc["run"] < 10**16 and target in PRIMARY and doc["image"] in (IMAGES[target], DESKTOP_IMAGES[target])
              and mode in ("virtualized", "emulated") and "virtual" in limits,
              "hosted results require the matching virtual machine and run ID")
        check(doc["image"] != "windows-2025" or "server" in limits, "record the server limitation")
        check(os_name != "linux" or (doc["backend"] == "xvfb" and "xvfb" in limits),
              "record the hosted virtual display")
    else:
        check(doc["run"] == 0 and doc["image"] == source, "invalid local provenance")
    check(mode != "virtualized" or "virtual" in limits, "record virtualization")
    check(mode != "native" or "virtual" not in limits and doc["backend"] != "xvfb",
          "conflicting native claim")
    check(doc["backend"] != "xvfb" or "xvfb" in limits, "record the virtual display")
    procs = doc["processes"]
    fields(procs, "node python electron helper app")
    for name, item in procs.items():
        if item is None:
            continue
        fields(item, "arch version")
        check(item["arch"] in ARCHES and isinstance(item["version"], str)
              and re.fullmatch(VERSION, item["version"]), "missing process architecture or version")
    if mode in ("native", "virtualized"):
        check((target == "mac" or target.endswith("-" + doc["machine"]))
              and all(p is None or p["arch"] == doc["machine"] for p in procs.values())
              and "translated" not in limits, "machine or process architecture mismatch")
    observations = doc["observations"]
    check(isinstance(observations, list) and 0 < len(observations) <= len(rows), "empty or oversized result")
    seen = set()
    for obs in observations:
        fields(obs, "id method outcome reason risk")
        key, method, outcome = obs["id"], obs["method"], obs["outcome"]
        check(isinstance(key, str) and key in rows and key not in seen, "duplicate or inapplicable check")
        seen.add(key)
        check(method in rows[key]["evidence"], "wrong method for " + key)
        check((source == "volunteer") == (method == "community"), "wrong claim provenance")
        check(outcome in ("passed", "failed", "blocked", "skipped", "untested"), "unknown outcome")
        check(obs["risk"] in ("none", *RISKS) and (obs["risk"] == "none" or outcome == "failed"),
              "a safety incident must be recorded as a failure")
        check(obs["reason"] == "ok" if outcome == "passed" else obs["reason"] in REASONS,
              "missing or conflicting outcome reason")
        if outcome == "passed":
            check(eligible(doc, obs, rows[key]), "ineligible execution for " + key)
    return len(seen)


def eligible(doc, obs, row):
    """A reported pass requires a matching runtime. It still needs independent review."""
    mode, method, key = doc["execution"], obs["method"], obs["id"]
    procs, limits = doc["processes"], doc["limitations"]
    if mode not in ("native", "virtualized"):
        return False
    if row["tier"] == 3 and (mode != "native" or method not in ("device", "community")
                             or any(x in limits for x in ("synthetic", "no-hardware", "no-devices"))):
        return False
    if doc["target"] == "mac":
        return procs["app"] is not None
    if method != "community" and (not procs["node"] or not procs["node"]["version"].startswith("24.")
                                  or not procs["python"]):
        return False
    if method in ("host", "manual", "device", "community") and (
            not procs["electron"] or doc["backend"] in ("unknown", "headless")):
        return False
    if key == "SETUP-04" and not procs["helper"]:
        return False
    incompatible = {"WEB-09.shader": "no-webgl", "WEB-09.video": "no-media",
                    "SETUP-03": "no-ntfs", "SETUP-04": "no-helper", "MENU-08.tone": "no-audio"}
    return incompatible.get(key) not in limits


def community(doc, size):
    """Return candidate claims for a human to investigate. Never issue release credit."""
    spec = decode(regular_file(HERE / "compatibility.json", unique_link=False))
    fields(doc, "format type version build os cpu backend environment controller automatic observed limitations")
    check(size <= spec["limit"] and type(doc["format"]) is int and doc["format"] == spec["format"]
          and doc["type"] == spec["type"] and doc["limitations"] == spec["limitations"],
          "unknown volunteer format, size or limitations")
    check(type(doc["build"]) is int and 0 < doc["build"] <= 99999999 and isinstance(doc["version"], str)
          and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6}){2}", doc["version"]), "unexpected version")
    for key, allowed in spec["fields"].items():
        check(doc[key] in allowed, "unknown volunteer category")
    check(doc["backend"] in (doc["os"], "unknown") or
          doc["os"] == "linux" and doc["backend"] in ("wayland", "x11"), "conflicting display")
    for group in ("automatic", "observed"):
        fields(doc[group], " ".join(spec[group]))
        check(all(value in spec[group + "Values"] for value in doc[group].values()), "unknown check result")
    seen = doc["observed"]
    check(seen["reconnect"] != "confirmed" or seen["controller"] == "confirmed", "unconfirmed input")
    check(doc["controller"] != "none" or seen["controller"] != "confirmed", "missing controller")
    return {key: seen[item] for item, key in VOLUNTEER.items() if seen[item] != "skipped"
            and doc["environment"] == "physical"}
