"""Select the reviewed 3.0 Game Gallery without changing the Mac reference."""
from contract.bundle import Plan
from contract.manifests import GALLERY
from contract.safety import checked_files, check, read_json, sha


def with_gallery(project, plan):
    if plan.manifest["profile"] != "official":
        return plan
    root = project / "reference"
    previous = read_json(root / "mac/gallery.json")
    seed = read_json(root / "gallery-v1.json")
    check(seed == {**previous, "version": "1.2.2", "manifest": GALLERY["1.2.2"],
                   "commit": "cee402e1a1d1b06b0fa1ca5c9fccdea1f473f236"},
          "unreviewed Game Gallery selection")
    prefix = "Shops/Game Gallery/"
    resources = plan.manifest["resources"]
    shops = [item for item in resources if item["kind"] == "shop"]
    check(len(shops) == 1 and shops[0]["id"] == seed["id"] and shops[0]["destination"] + "/" == prefix
          and shops[0]["version"] == previous["version"]
          and sha(plan.files[prefix + "TeleOS-Shop.xml"]) == previous["manifest"],
          "unexpected Game Gallery baseline")
    source = root / "gallery-v1"
    changed = checked_files(source, {
        "TeleOS-Shop.xml": seed["manifest"],
        "NOTICE": "97b044a862f1123b7337605dd72057bc62792a9a8112b34e961806a424dca7cc",
    })
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    updated = [{**item, "version": seed["version"]} if item is shops[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": updated,
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
