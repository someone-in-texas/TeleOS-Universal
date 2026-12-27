"""Pure event selection shared by the two unprivileged verification workflows."""
import json
import os
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from retest import PRIMARY, affected, diff

OWNER = "someone-in-texas"
REPOS = {"TeleOS-Platform": 1509102070, "TeleOS-Universal": 1509102626}
BOOTSTRAP = "refs/heads/codex/teleos-3-readiness"
QUICK = ["linux-x64"]


def require(value):
    if not value:
        raise ValueError("Unsupported verification request")


def route(project, event, data, ref, level):
    repo = data["repository"]
    visibility = repo.get("visibility")
    require(repo["full_name"] == OWNER + "/" + project and repo["id"] == REPOS[project]
            and repo["owner"]["id"] == 225304264 and repo["fork"] is False)
    require(visibility in ("private", "public") and repo["private"] is (visibility == "private"))
    require(level in ("high", "routine", "review", "docs"))
    public = visibility == "public"
    platform = project == "TeleOS-Platform"
    requested = None
    target = "all"
    if event == "schedule":
        require(public and ref == "refs/heads/" + repo["default_branch"])
        requested = "full"
    elif event == "workflow_dispatch":
        requested, target = data["inputs"]["mode"], data["inputs"]["target"]
        require(requested in ("quick", "full") and target in ("all", *PRIMARY))
    elif event == "push":
        require(ref.startswith("refs/heads/") and data.get("deleted") is False)
        if not public and ref == BOOTSTRAP:
            subject = data["head_commit"]["message"].splitlines()[0]
            marker = re.search(r" \[CI ([a-z]+)(?: ([a-z0-9-]+))?\]$", subject)
            if marker:
                requested, target = marker[1], marker[2] or "all"
                require(requested in ("quick", "full", "pilot") and target in ("all", *PRIMARY))
                require(requested != "pilot" or platform and target == "all")
            else:
                require("[CI " not in subject)
    elif event == "pull_request":
        # The ordinary same-repository push already checks its branch. Still
        # test the proposed merge for high-risk public work and fork PRs.
        head = data["pull_request"]["head"]["repo"]
        if head and head["id"] == repo["id"] and not (public and level == "high"):
            requested = "duplicate"
        elif public and level == "high":
            requested = "full"
    else:
        raise ValueError("Unknown event")
    mode = requested or (level if level in ("docs", "review") else "quick")
    if mode in ("docs", "review", "duplicate"):
        selected = []
    elif target != "all":
        selected = [target]
    elif mode == "full" or public or event == "workflow_dispatch":
        selected = list(PRIMARY)
    else:
        selected = list(QUICK)
    # Platform has only one portable job. A target there filters review
    # context, never the policy's required target set.
    return {"mode": mode, "targets": selected, "exchange": not platform and
            mode == "full" and selected == list(PRIMARY)}


def passed(mode, exchange, desktop, transfers):
    if mode in ("docs", "review", "duplicate"):
        return desktop == transfers == "skipped" and not exchange
    return mode in ("quick", "full") and desktop == "success" and transfers == (
        "success" if exchange else "skipped")


def main():
    if sys.argv[1:] == ["summary"]:
        require(os.environ["PLAN"] == "success" and os.environ["EXCHANGE"] in ("true", "false"))
        require(passed(os.environ["MODE"], os.environ["EXCHANGE"] == "true",
                       os.environ["DESKTOP"], os.environ["TRANSFERS"]))
        return
    project = sys.argv[1]
    event = os.environ["GITHUB_EVENT_NAME"]
    data = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())
    require(os.environ["GITHUB_REPOSITORY"] == OWNER + "/" + project)
    head, base = os.environ["GITHUB_SHA"], data.get("before")
    if event == "pull_request":
        base = data["pull_request"]["base"]["sha"]
    level = affected(diff(base, head))["level"]
    plan = route(project, event, data, os.environ["GITHUB_REF"], level)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        for key, value in plan.items():
            print(key + "=" + (value if isinstance(value, str) else json.dumps(value, separators=(",", ":"))),
                  file=out)
    print("Verification", plan["mode"], "·", level, "·",
          "portable" if project == "TeleOS-Platform" else ", ".join(plan["targets"]) or "no desktop")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, IndexError):
        sys.exit("Unknown destination or incomplete verification. Inspect the selected jobs.")
