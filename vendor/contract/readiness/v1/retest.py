"""Map reviewed Git changes to impacted acceptance checks, without running their contents."""
import argparse
import json
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
PRIMARY = ("windows-x64", "windows-arm64", "linux-x64", "linux-arm64")
# A documentation diff loses its fast path if it changes runnable instructions.
COMMAND = re.compile(r"^\s{4}|\$ |~~~|&#96;|<script|"
                     r"\b(?:npm|npx|node|python[0-9.]*|pip|git|gh|bash|sh|sudo|curl|wget|"
                     r"powershell|pwsh|cmake|make|brew|apt|dnf|winget|choco|echo|export|set-executionpolicy)\s+\S|"
                     r"https?://\S+\.(?:exe|msi|sh|zip|gz|dmg)|(?:^|\s)\./", re.I)
SENSITIVE = re.compile(r"(?:^|/)(?:\.github|contract|reference|release|parity|fixtures?|permissions?|"
                       r"src/(?:input|runtime|host|packages|saves|updates)|tools)(?:$|/)|"
                       r"electron|sdl|package|driver|sandbox|native|bridge|(?:^|[-_.])lock|"
                       r"storage|installer|install[.-]|setup|spec[.-]|^(?:agents|changelog|security|notice)\b",
                       re.I)
AREAS = (
    (r"^src/photos/|^src/console/(?:ui/)?(?:photo|gallery)", ("PHOTO-", "HOME-", "S18", "S10")),
    (r"^src/console/(?:ui/)?(?:guide|settings|menu|panel|key|shortcut|command|feedback|compatib)",
     ("P0", "MENU-", "HOME-", "HOST-", "CHECK-", "PAD-", "S10", "S17", "S18")),
    (r"^src/console/(?:ui/)?(?:shop|wish|discov)", ("SHOP-", "HOME-", "CART-", "UPD-")),
    (r"^src/console/(?:ui/)?(?:history|unread|game-manager)", ("HOME-", "STAT-", "CART-", "P0")),
    (r"^src/console/ui/[\w-]+\.(?:css|html)$", ("P0", "MENU-", "HOME-", "HOST-", "SHOP-", "PHOTO-")),
    (r"^tests/[^/]+\.(?:test\.cjs|py)$|^src/checks/", ("",)),
)


def classify(path, lines=None):
    path = path.lower()
    if path.startswith(("release/evidence/", "parity/results/")) or path == "release/review.json":
        return "review", ("",)
    if SENSITIVE.search(path) or path.startswith(("docs/save", "docs/setting", "docs/agent-")):
        return "high", ("",)
    if path.endswith(".md") or path in ("license", "license.txt"):
        if lines is not None and not any(COMMAND.search(s) or chr(96) in s for s in lines):
            return "docs", ()
        return "high", ("",)
    for pattern, ids in AREAS:
        if re.search(pattern, path):
            return "routine", ids
    return "high", ("",)


def affected(changes, release=False):
    """None means no reliable comparison. Never route it to a cheap documentation check."""
    policy = json.loads((HERE / "policy.json").read_text(encoding="utf-8"))["checks"]
    rank = ("docs", "review", "routine", "high")
    levels, prefixes = [], set()
    for path, lines in (changes or {"unknown": None}).items():
        level, ids = classify(path, lines)
        levels.append(level)
        prefixes.update(ids)
    by_target = {}
    for target in ("mac", *PRIMARY):
        groups = {"all", "mac" if target == "mac" else "universal"}
        if target.startswith("windows-"):
            groups.add("windows")
        by_target[target] = [key for key, item in policy.items() if item["targets"] in groups
                             and (key.startswith(tuple(prefixes)) or release and item["tier"] == 1)]
    return {"level": max(levels, key=rank.index), "release": release, "checks": by_target}


def diff(base, head):
    valid = lambda sha: isinstance(sha, str) and re.fullmatch("[a-f0-9]{40}", sha) and sha != "0" * 40
    if not valid(base) or not valid(head):
        return None

    def git(*args):
        result = subprocess.run(["git", "--no-optional-locks", "diff", "--no-ext-diff", "--no-textconv",
                                 "--no-renames", *args, base, head, "--"], capture_output=True, timeout=30,
                                check=True)
        if len(result.stdout) > 2**21:
            raise ValueError("diff too large")
        return result.stdout.decode("utf-8")

    try:
        paths = git("--name-only", "-z").rstrip("\0").split("\0")
        if not all(paths) or len(paths) > 512:
            return None
        changed = dict.fromkeys(paths)
        if not all(p.lower().endswith(".md") or p.lower() in ("license", "license.txt") for p in paths):
            return changed
        patch = git("--unified=0")
        if re.search(r"^(?:Binary files|old mode|new mode|new file mode (?!100644)|deleted file mode)",
                     patch, re.M):
            return None
        # Inspect both sides of hunks. A new line inside a code fence can be executable
        # even if it looks like prose (for example a changed value or continuation).
        for path in paths:
            for revision in (base, head):
                result = subprocess.run(["git", "cat-file", "blob", revision + ":" + path],
                                        capture_output=True, timeout=10)
                if result.returncode:
                    if revision == head:
                        return None
                    continue
                if len(result.stdout) > 2**20:
                    return None
                fence = None
                for line in result.stdout.decode("utf-8").splitlines():
                    marker = line.lstrip(" >\t")[:3]
                    if marker in (chr(96) * 3, "~~~"):
                        fence = None if fence == marker else marker
                    elif fence and line.strip() and ("\n+" + line + "\n" in patch or "\n-" + line + "\n" in patch):
                        return None
        edits = [s[1:] for s in patch.splitlines() if s.startswith(("+", "-"))
                 and not s.startswith(("+++ b/", "--- a/"))]
        return dict.fromkeys(paths, edits) if edits else None
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base", help="previous full Git SHA")
    p.add_argument("head", help="candidate full Git SHA")
    p.add_argument("--release", action="store_true")
    args = p.parse_args()
    print(json.dumps(affected(diff(args.base, args.head), args.release), indent=2))


if __name__ == "__main__":
    main()
