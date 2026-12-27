"""Offline Markdown links in a checkout. Never follow external requests."""
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit


def anchors(source):
    found = set()
    for line in source.splitlines():
        heading = re.match(r"^#{1,6}\s+(.+)$", line)
        if heading:
            slug = re.sub(r"[^\w -]", "", heading[1].lower()).strip().replace(" ", "-")
            found.add(slug)
        found.update(re.findall(r'<a (?:id|name)="([^"]+)"', line))
    return found


def check():
    root = Path.cwd().resolve()
    files = set(subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")) - {""}
    count = 0
    for name in sorted(f for f in files if f.lower().endswith(".md")):
        path = root / name
        if not path.is_file() or path.resolve() != path:
            raise ValueError("invalid Markdown input")
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r"!?\[[^\]\n]*\]\(([^()\s]+)\)", text):
            url = urlsplit(match[1])
            if url.scheme in ("https", "http", "mailto"):
                continue
            line = 1 + text[:match.start()].count("\n")
            to = (path.parent / unquote(url.path)).resolve() if url.path else path
            rel = to.relative_to(root).as_posix()
            directory = to.is_dir() and (to == root or any(f.startswith(rel + "/") for f in files))
            if url.netloc or url.scheme or not (directory or (rel in files and to.is_file())):
                raise ValueError("untracked local link at line " + str(line))
            if url.fragment and rel.endswith(".md") and unquote(url.fragment) not in anchors(
                    to.read_text(encoding="utf-8")):
                raise ValueError("unknown local anchor at line " + str(line))
            count += 1
    if not count:
        raise ValueError("no documentation links")
    print("Checked", count, "local links.")


if __name__ == "__main__":
    check()
