"""Map every selected package to the notices actually in the built payload."""
from hashlib import sha256
from pathlib import PurePosixPath


EMPTY = sha256(b"").hexdigest()
GENERATED = {"catalog.json", "src/runtime/game-preload.cjs", "src/runtime/reader-preload.cjs"}
GALLERY = "org.teleos.game-gallery"


def require(value):
    if not value:
        raise ValueError("review notice coverage and the exact application file list")


def notice_index(files, plan, app_files, extras):
    """Inputs must already have passed selection, contract and media checks."""
    entries = dict(files)
    rows = [
        "TeleOS Universal development build",
        "Paths are relative to this file. Keep all accompanying notices.",
        "Use build.json for the complete file list and SHA-256 values.",
        "",
        "Application and launcher",
        "  app/LICENSE",
        "  app/NOTICE",
        "  See the corresponding resource notices for catalog entries and media.",
        "  For Electron and Chromium see LICENSE and LICENSES.chromium.html",
        "  in the outer preview folder or beside this file inside a Mac app.",
    ]

    def take(name, expected=None):
        value = entries.pop(name, None)
        require(value and value != EMPTY and (expected is None or value == expected))

    software = set(app_files)
    require({"LICENSE", "NOTICE"} <= software and not software.intersection(GENERATED))
    for name in software | GENERATED:
        take("app/" + name)
    take("resources/manifest.json", sha256(plan.content).hexdigest())
    manifest = plan.manifest
    bundle = manifest["files"]
    notices = manifest["notices"]
    require({"resources/" + name for name in bundle} ==
            {name for name in entries if name.startswith("resources/")})
    used = set()
    for name in notices.values():
        require(name in bundle)
        take("resources/" + name, bundle[name])
    for item in manifest["resources"]:
        folder = item["destination"]
        names = sorted(name for name in bundle if name.startswith(folder + "/"))
        require(names and item["notices"])
        declared = []
        for key in item["notices"]:
            require(key in notices)
            used.add(key)
            declared.append(notices[key])
        for name in names:
            take("resources/" + name, bundle[name])
            base = PurePosixPath(name).name.upper().split(".")[0]
            if base in ("LICENSE", "LICENCE", "NOTICE", "COPYING", "CREDITS", "ATTRIBUTION"):
                declared.append(name)
        rows.extend(["", item["id"] + "  " + item["version"], "  resources/" + folder + "/"])
        rows.extend("  resources/" + path for path in declared)
        if item["id"] == GALLERY:
            require(folder + "/NOTICE" in declared)
            rows.extend(["  Check the separate Gallery preview permissions and game credits.",
                         "  A listing does not grant redistribution rights to a game or its artwork."])
    require(used == set(notices))
    for folder, pinned in extras.items():
        require(folder in ("presentation", "orbit") and {"LICENSE", "NOTICE"} <= pinned.keys())
        for name, expected in pinned.items():
            take(folder + "/" + name, expected)
        rows.extend(["", "Home media" if folder == "presentation" else "Orbit Arcade example",
                     "  " + folder + "/LICENSE", "  " + folder + "/NOTICE"])
    require(not entries)
    rows.extend(["", "Check media, third-party components, marks and commercial terms separately.",
                 "No endorsement or authorization to distribute this build is implied.", ""])
    return "\n".join(rows).encode("utf-8")
