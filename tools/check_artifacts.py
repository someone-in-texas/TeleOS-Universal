"""Last, independent allowlist before a hosted verification job can upload JSON."""
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from readiness import ROOT, ev, publish_local, require, revision, validate_output


def collect(target, suite, commit, run, destination, announce):
    require(target in ev.PRIMARY and suite in ("quick", "full", "consume"))
    raw = validate_output(ROOT / "out/evidence", "report.json", True, target, commit)
    report = ev.decode(raw)
    require(report["source"] == "actions" and report["run"] == run and report["execution"] == "virtualized")
    require(report["image"] == (ev.IMAGES if suite == "consume" else ev.DESKTOP_IMAGES)[target])
    if suite == "consume":
        require([row["id"] for row in report["observations"]] == ["S12.exchange"])
    publish_local(destination / "reviewed-results", "report.json", raw)
    announce()
    if suite == "full" or suite == "consume" and target == "linux-x64":
        slot = 6 if suite == "consume" else dict(zip(ev.PRIMARY, (1, 3, 4, 5)))[target]
        data = validate_output(ROOT / "out/transfer", "pilot.json", False, slot, commit)
        publish_local(destination / "reviewed-pilot", "pilot.json", data)


def announce_report():
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print("report=ready", file=output)


if __name__ == "__main__":
    try:
        require(os.environ.get("GITHUB_ACTIONS") == "true")
        collect(os.environ["TARGET"], os.environ["SUITE"], revision(), int(os.environ["GITHUB_RUN_ID"]),
                Path(os.environ["RUNNER_TEMP"]).resolve(strict=True), announce_report)
    except Exception:
        sys.exit("Missing or invalid runner evidence or transfer fixture.")
