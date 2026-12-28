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
                   "commit": "1a9021fcd656c63bcdce39b9383766e200dcd0e9"},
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
        "NOTICE": "f57e453a961a1169eb0f16a4aeb94d7aa40ec012bc2401545d710865cb0ed955",
    })
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    updated = [{**item, "version": seed["version"]} if item is shops[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": updated,
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
