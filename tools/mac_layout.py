"""Turn the checked portable Mac inputs into one development app bundle."""
import json
import plistlib
import re

from archives import MACHINES, MATRIX, machine
from preview_layout import DEFAULT, INDEX, MAC, NAMES, Layout, check, digest, player_files

TITLE = "TeleOS Universal Preview"
IDENTIFIER = "org.teleos.universal.preview"
CONTENTS = "Electron.app/Contents/"
RESOURCES = CONTENTS + "Resources/"
TOOLS = ("Electron Framework.framework/Versions/A/Helpers/app_shim_loader",
         "Electron Framework.framework/Versions/A/Helpers/chrome_crashpad_handler",
         "Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib",
         "Electron Framework.framework/Versions/A/Libraries/libvk_swiftshader.dylib",
         "Squirrel.framework/Versions/A/Resources/ShipIt")
FRAMEWORKS = ("Electron Framework", "Mantle", "ReactiveObjC", "Squirrel")
HELPERS = ("", " (Renderer)", " (Plugin)", " (GPU)")
EXTRAS = ("LICENSE", "LICENSES.chromium.html", "version", "AGENTS.md", "GAME-TESTING.md", DEFAULT)
EXECUTABLE = CONTENTS + "MacOS/" + TITLE


def application_info(data, version, role=None):
    info = plistlib.loads(data)
    stem = "Electron" if role is None else "Electron Helper" + role
    check(info["CFBundlePackageType"] == "APPL" and info["CFBundleName"] == stem and
          info.get("CFBundleExecutable", stem) == stem and role in (None, *HELPERS))
    display = stem.replace("Electron", TITLE, 1)
    identifier = IDENTIFIER
    if role is None:
        check(info["CFBundleIdentifier"] == "com.github.Electron" and
              info["CFBundleVersion"] == MATRIX["electron"] and re.fullmatch(r"\d+\.\d+\.\d+", version))
        # The stock demo archive is not part of this layout. Electron loads
        # the verified resources/app directory like the other desktop builds.
        check(set(info.pop("ElectronAsarIntegrity")) == {"Resources/default_app.asar"})
        info.update(CFBundleVersion=version, CFBundleShortVersionString=version,
                    NSAppTransportSecurity={"NSAllowsArbitraryLoads": False})
    else:
        check(info["CFBundleIdentifier"] == "com.github.Electron.helper")
        identifier += ".helper" + ("." + role[2:-1].lower() if role else "")
    info.update(CFBundleName=display, CFBundleDisplayName=display,
                CFBundleExecutable=display, CFBundleIdentifier=identifier)
    return plistlib.dumps(info, sort_keys=True)


def helper_path(name):
    for role in HELPERS:
        old = "Electron Helper" + role
        base = MAC + old + ".app"
        if name == base or name.startswith(base + "/"):
            new = TITLE + " Helper" + role
            suffix = name[len(base):]
            if suffix == "/Contents/MacOS/" + old:
                suffix = "/Contents/MacOS/" + new
            return MAC + new + ".app" + suffix, role
    return name, None


def executable_paths():
    expected = {EXECUTABLE, *(MAC + name for name in TOOLS)}
    for framework in FRAMEWORKS:
        expected.add(MAC + framework + ".framework/Versions/A/" + framework)
    for role in HELPERS:
        label = TITLE + " Helper" + role
        expected.add(MAC + label + ".app/Contents/MacOS/" + label)
    return expected


def app_layout(source):
    check(source.system == "darwin" and source.target in MATRIX["targets"])
    player_files(source.records)
    layout = Layout(source.target)
    locales = []
    raw = source.data["resources/build.json"]
    check(source.data["resources/teleos.sha256"] == (digest(raw) + "\n").encode())
    build = json.loads(raw)
    check(build["target"] == source.target and build["electron"] == MATRIX["electron"])
    check(source.data["version"] == MATRIX["electron"].encode() and source.data[DEFAULT] == b"0\n" and
          source.data[RESOURCES + "default_app.asar"] and build["format"] == 1)
    version = json.loads(source.data["resources/app/package.json"])["version"]
    for name, row in source.records.items():
        data = source.data.get(name)
        if name in (INDEX, NAMES["darwin"], "resources", "resources/build.json", "resources/teleos.sha256",
                    RESOURCES + "default_app.asar"):
            continue
        if name.startswith("resources/"):
            dest = RESOURCES + name[len("resources/"):]
        elif name in (*EXTRAS, "Settings"):
            dest = RESOURCES + name
        else:
            check(name in ("Electron.app", "Electron.app/Contents") or name.startswith(CONTENTS))
            dest, role = helper_path(name)
            if name == CONTENTS + "MacOS/Electron":
                dest = EXECUTABLE
            if name == CONTENTS + "Info.plist" or role is not None and name.endswith("/Contents/Info.plist"):
                data = application_info(data, version, role)
            if name.startswith(RESOURCES) and name != RESOURCES + "electron.icns":
                locale = name[len(RESOURCES):]
                check(row["kind"] == "directory" and re.fullmatch(r"[a-z]{2,3}(?:_[A-Z0-9]{2,3})?\.lproj", locale))
                locales.append(locale)
        layout.add(dest, data, row.get("executable", False), row.get("to"))

    executables = {name for name, row in layout.records.items() if row.get("executable")}
    check(executables == executable_paths(), "review the Mac runtime executables")
    for name in executables:
        check(machine(layout.data[name][:4096], "darwin") == MACHINES["darwin"][1][source.target["arch"]])
    for key in (*EXTRAS, "electron.icns"):
        check(key not in build["files"])
        build["files"][key] = digest(layout.data[RESOURCES + key])
    check(build["files"] == {k[len(RESOURCES):]: digest(v) for k, v in layout.data.items()
                             if k.startswith(RESOURCES)})
    check(0 < len(locales) <= 128 and CONTENTS + "Info.plist" in layout.data and
          all(MAC + TITLE + " Helper" + role + ".app/Contents/Info.plist" in layout.data for role in HELPERS))
    build["locales"] = sorted(locales)
    manifest = (json.dumps(build, indent=2, sort_keys=True) + "\n").encode()
    layout.add(RESOURCES + "build.json", manifest)
    layout.add(RESOURCES + "teleos.sha256", (digest(manifest) + "\n").encode())
    return layout
