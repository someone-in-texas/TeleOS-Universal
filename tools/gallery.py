"""Select the reviewed 3.0 Game Gallery without changing the Mac reference."""
from contract.bundle import Plan
from contract.manifests import GALLERY, GALLERY_MOVES
from contract.safety import checked_files, check, read_json, sha


def with_gallery(project, plan):
    if plan.manifest["profile"] != "official":
        return plan
    root = project / "reference"
    previous = read_json(root / "mac/gallery.json")
    seed = read_json(root / "gallery-v1.json")
    check(seed == {**previous, "version": "1.2.8", "manifest": GALLERY["1.2.8"],
                   "moves": GALLERY_MOVES["1.2.8"], "commit": "e0b9a106dd8688456284dc60a3fadd1787666fd4"},
          "unreviewed Game Gallery selection")
    prefix = "Shops/Game Gallery/"
    resources = plan.manifest["resources"]
    shops = [item for item in resources if item["kind"] == "shop"]
    check(len(shops) == 1 and shops[0]["id"] == seed["id"] and shops[0]["destination"] + "/" == prefix
          and shops[0]["version"] == previous["version"]
          and sha(plan.files[prefix + "TeleOS-Shop.xml"]) == previous["manifest"],
          "unexpected Game Gallery baseline")
    # Recovery only accepts byte-for-byte historical public catalogs.
    check(sha((root / "gallery-history-v1.json").read_bytes()) ==
          "d923d9c3316486c58bf93dea604dda7204f109d72fddff19ec946124b64f80fa", "unreviewed historical catalog bytes")
    source = root / "gallery-v1"
    changed = checked_files(source, {
        "TeleOS-Shop.xml": seed["manifest"],
        "TeleOS-Source-Moves.xml": seed["moves"],
        "NOTICE": "b2384bdae9e3b44d53575d725b5eb6e15cd55ed127a6da0900b211d1c85f91a4",
    })
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    updated = [{**item, "version": seed["version"]} if item is shops[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": updated,
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
