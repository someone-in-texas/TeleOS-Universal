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
    check(seed == {**previous, "version": "1.2.12", "manifest": GALLERY["1.2.12"],
                   "moves": GALLERY_MOVES["1.2.12"], "commit": "1b7994e8e41a737829f1e857ecdd30cd6f380696"},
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
          "a422fcd249068a11b179cb31594f6a0f45e1639a25aa819155aa0e44db144ddc", "unreviewed historical catalog bytes")
    source = root / "gallery-v1"
    changed = checked_files(source, {
        "TeleOS-Shop.xml": seed["manifest"],
        "TeleOS-Source-Moves.xml": seed["moves"],
        "NOTICE": "754c168a2ac236c8af3ff4f780aba11e2df84d4cc36e04571ff683a6b8a4791a",
    })
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    updated = [{**item, "version": seed["version"]} if item is shops[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": updated,
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
