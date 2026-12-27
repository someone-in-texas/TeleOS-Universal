"""Compile metadata for a reviewed offline payload. Never load this code inside a game."""
import json
import os
import re

from contract import bundle, manifests
from catalog import profile, shop
from contract.safety import (check, checked_files, real_directory, regular_file,
                             safe, sha)

# A staged label can select only these two reviewed inputs. A manifest
# written alongside an arbitrary game does not grant it execution.
APPROVED = {
    "fork": "9de3bf3409c853057d0c20a5f6d975f3cf18f9744d4f6731d9c1c3806e8d9d2e",
    "official": "ddf5f36c773d292c2e1c0680989bf83773fc6cf9b517fe3bb57ef964e706355c",
}


def included(project):
    """The same pinned selection as a public Mac export, available offline."""
    plan = bundle.plan(bundle.profile(bundle.OFFICIAL), {"mac": project / "reference/mac/bundle"})
    check(sha(plan.content) == APPROVED["official"], "review changed default before execution")
    return plan


def selection(project, label):
    # Never pick up a staged directory implicitly. Older commands may still
    # explicitly select a reviewed out/official export for comparison.
    if label is None or (label == "official" and not os.path.lexists(project / "out/official")):
        return included(project)
    if label == "bench" and not os.path.lexists(project / "out/bench"):
        plan = bundle.plan(bundle.profile("fork"), bundle.roots([], project))
        check(sha(plan.content) == APPROVED["fork"], "review changed diagnostic before execution")
        return plan
    check(re.fullmatch("[A-Za-z0-9][A-Za-z0-9_-]{0,95}", label), "invalid bundle label")
    root = project / "out" / safe(label)
    real_directory(root)
    raw = regular_file(root / "manifest.json", limit=2 * 1024**2)
    version = sha(raw)
    check(version in APPROVED.values(), "only reviewed offline bundles can run")
    manifest = json.loads(raw)
    required = {"official": "official", "bench": "fork"}.get(label, manifest["profile"])
    check(manifest["profile"] == required and APPROVED[required] == version, "bundle identity mismatch")
    allowed = {**manifest["files"], "manifest.json": version}
    files = checked_files(root, allowed)
    files.pop("manifest.json")
    plan = bundle.Plan(manifest, files, (root,))
    check(plan.content == raw, "noncanonical manifest")
    return plan


def preview(project, name, roots):
    """An explicit source selection. Never promote a staged manifest to this path."""
    if name == "minimal":
        document = bundle.profile(name)
    else:
        check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,95}\.local\.json", name),
              "use minimal or a NAME.local.json profile in the checkout root")
        document = bundle.profile(project / safe(name))
        check(document["id"] != "official", "use the reviewed official bundle by label")
    inputs = bundle.roots(roots, project)
    used = {item["root"] for item in document["resources"] + document["notices"]}
    check(inputs.keys() - {"fixtures"} <= used, "unused profile root")
    plan = bundle.plan(document, inputs)
    # Only the reviewed Gallery can be an included repository catalog.
    # The contract checks its complete declaration and file digests.
    shops = [item["id"] for item in bundle.profile("official")["resources"] if item["kind"] == "shop"]
    check(all(item["kind"] != "shop" or item["id"] in shops for item in document["resources"]),
          "preview custom shops separately through Discover")
    return plan


def metadata(plan):
    games = []
    profiles = []
    shops = []
    identities = set()
    for item in plan.manifest["resources"]:
        prefix = item["destination"] + "/"
        files = {name[len(prefix):]: data for name, data in plan.files.items() if name.startswith(prefix)}
        identity, version = manifests.validate(item["kind"], files, identities)
        check(identity == item["id"] and (version or "unversioned") == item["version"],
              "reviewed resource identity differs")
        if item["kind"] == "controller":
            profiles.append(profile(files["Controller.xml"]))
            continue
        if item["kind"] == "shop":
            shops.append(shop(files["TeleOS-Shop.xml"]))
            continue
        xml = manifests.parse(files["cartridge.xml"], "cartridge")
        runtime = xml.find("runtime")
        check(runtime.get("network", "offline") == "offline", "online cartridges require separate review")
        web_root = runtime.get("root", ".")
        folder = prefix if web_root == "." else prefix + safe(web_root) + "/"
        entry = runtime.get("entry", "index.html")
        assets = {name[len(folder):]: value for name, value in plan.manifest["files"].items()
                  if name.startswith(folder)}
        buttons = xml.find("input")
        controls = {} if buttons is None else buttons.attrib
        count = xml.find("players")
        players = {} if count is None else count.attrib
        games.append({
            "id": identity,
            "title": xml.findtext("title").strip(),
            "developer": xml.findtext("developer", "").strip(),
            "description": xml.findtext("description", "").strip(),
            "controls": xml.findtext("controls", "").strip(),
            "genre": xml.findtext("genre", "").strip(),
            "updated": xml.findtext("updated", "").strip(),
            "icon": xml.find("icon").get("src") if xml.find("icon") is not None else None,
            "version": version,
            "directory": item["destination"],
            "manifest": sha(files["cartridge.xml"]),
            "root": folder.rstrip("/"),
            "entry": entry,
            "entryBytes": len(plan.files[folder + entry]),
            "log": xml.find("developerLog").get("src") if xml.find("developerLog") is not None else None,
            "assets": assets,
            "maxPlayers": int(players.get("max", 1)),
            "minPlayers": int(players.get("min", 1)),
            "viewportWidth": int(runtime.get("viewportWidth", 0)) or None,
            "managed": runtime.get("suspension", "managed") == "managed",
            "panel": controls.get("controllerPanel"),
            "windowedOnly": controls.get("windowedOnly"),
            "rawHoripad": controls.get("gamepads") == "horipad-native",
        })
    return {"format": 1, "bundle": sha(plan.content), "games": games, "profiles": profiles, "shops": shops}
