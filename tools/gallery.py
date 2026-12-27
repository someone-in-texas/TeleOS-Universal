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
    check(seed == {**previous, "version": "1.2.1", "manifest": GALLERY["1.2.1"],
                   "commit": "4be6c5bd381f4e9cb8ebd6fca56d5306b7027330"},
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
        "NOTICE": "781a6fbac083edc755105cea1a1a6dccccd0336fa1b74cdc77666cc038ad6ec6",
    })
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    updated = [{**item, "version": seed["version"]} if item is shops[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": updated,
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
