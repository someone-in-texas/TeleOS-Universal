"""Audit the checkout offered to players. Distribution and rights still need human review."""
import hashlib
import json
from pathlib import Path
import re
import subprocess

from check_environment import require

MIT = "2e82fd9b9a342413288763ee56fd9cec2357feabb8247d565e7adb9b86bc94ba"
MEDIA = "8a7777c6767bc64562d3c2959d8df17fbc436cb0bf22aed6f77ff7bff612242c"
NOTICES = {
    "LICENSE": MIT,
    "NOTICE": "d0431c7d2a2ff3ac546b84a3e64eb474b8737becdf74fd1058e21efa6ef75b98",
    "reference/gallery-v1/NOTICE": "0f09c89bb0a28ece85a5945f45db08caed7351f9f9488f6b6ee6564d857469f9",
    "reference/mac/home/LICENSE": MIT,
    "reference/mac/home/NOTICE": MEDIA,
    "reference/mac/bundle/LICENSE": MIT,
    "reference/mac/bundle/NOTICE": MEDIA,
    "reference/mac/bundle/Shops/Game Gallery/NOTICE":
        "6914b4644c9fe6fdcdc59d177e8050f421e344f1c593f954cd4804d3d2372895",
    "tests/fixtures/orbit/LICENSE": MIT,
    "tests/fixtures/orbit/NOTICE": MEDIA,
    "vendor/contract/fixtures/LICENSE": MIT,
    "vendor/contract/fixtures/NOTICE": "08ce6cdda72a220f44c9926d329a8cfe5f320fd4b7de048b7f5a3ce2e6ae4ef0",
}

# Exact titles come from the complete passing test process. These cases use
# synthetic images and test keys. The recovery cases interrupt real child
# processes immediately before and after committing the selected copy.
INSTALL = (
    "BUILD-04 confirm the exact review once before any write or launch",
    "BUILD-04 reject untrusted source, target, host tools, occupied library and existing destinations",
    "BUILD-04 change of archive during confirmation or extraction prevents launch",
    "BUILD-04 release signature, complete image and independent native policy must all agree",
)
RECOVERY = (
    "UPD-12 launch the exact signed build with a fresh challenge and retain two functional selections",
    "UPD-12 preserve a slow live replacement until it signals ready or exits naturally",
    "UPD-12 an unrelated ready signal, missing monitor or malformed handle cannot select a copy",
    "UPD-12 retain the reservation when a launcher loses the monitor after a child takes the library",
    "UPD-12 fail before activation if the previous copy changes or cannot be verified again",
    "UPD-12 an interrupted extraction preserves the old version and allows a fresh review",
    "UPD-12 a verification failure while running freezes promotion even if the file returns",
    "UPD-12 recover the last committed selection on either side of installer interruption",
    "UPD-12 no recovery for a missing selection, an empty image or a legacy reservation",
    "UPD-12 keep only a reviewed selection with explicit confirmation once",
    "UPD-12 changed images, policy, operator files or library state stop recovery at confirmation",
    "UPD-12 distinguish an authenticated ready process from an unrelated, dead or old one",
    "UPD-12 poll every 100 ms up to 20 seconds and preserve a slow live launch at the boundary",
)


def verify_trials(titles):
    for case in INSTALL + RECOVERY:
        require(sum(title == case or title.startswith(case + " (") for title in titles) == 1)


def verify_instructions(readme, guide, manifest):
    require("git clone https://github.com/someone-in-texas/TeleOS-Universal.git\ncd TeleOS-Universal" in readme)
    require("(docs/agent-install-instructions.md)" in readme and "Development preview" in readme)
    for page in (readme, guide):
        require("https://github.com/someone-in-texas/TeleOS-for-Mac#how-to-install" in page)
        require("npm ci --ignore-scripts\nnpm run console:smoke" in page)
        require("npm run console" in page and "--no-sandbox" not in page)
    require("Back Up All Saves" in guide and "ask before deleting" in guide)
    require(manifest["scripts"]["console:smoke"] == "node tools/run.cjs --console --smoke")
    require(manifest["scripts"]["console"] == "node tools/run.cjs --console")


def audit_source(root):
    # Inspect what Git will actually publish, including fixtures and docs.
    entries = subprocess.check_output(["git", "ls-files", "--stage", "-z"], cwd=root, timeout=60)
    seen = set()
    for record in entries.decode("utf-8").rstrip("\x00").split("\x00"):
        meta, name = record.split("\t", 1)
        mode, oid, stage = meta.split()
        require(mode in ("100644", "100755") and stage == "0" and re.fullmatch("[0-9a-f]{40}", oid))
        require(name.casefold() not in seen)
        seen.add(name.casefold())
        path = root / name
        require(path.resolve(strict=True) == path and path.is_file() and root in path.parents)
        require(not {".local", "node_modules", "myphotos", "mycartridges", ".git"} &
                set(Path(name.casefold()).parts))
        require(not name.lower().endswith((".local.conf", ".pem", ".p12", ".sqlite", ".zip", ".log")))
        if path.name in ("NOTICE", "LICENSE"):
            require(name in NOTICES)
    for name, digest in NOTICES.items():
        require(name.casefold() in seen and hashlib.sha256((root / name).read_bytes()).hexdigest() == digest)
    for prefix in ("", "player"):
        require((root / prefix / "Settings/Contributor.conf").read_bytes() == b"0\n")
    for agreement in ("AGENTS.md", "player/AGENTS.md.in"):
        require("**Yes, I understand** in a new message" in (root / agreement).read_text("utf-8"))
    verify_instructions((root / "README.md").read_text("utf-8"),
                        (root / "docs/agent-install-instructions.md").read_text("utf-8"),
                        json.loads((root / "package.json").read_bytes()))
    return len(seen)
