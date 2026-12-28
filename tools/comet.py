"""Build the standalone Comet Run starter after verifying the historical Mac input."""
import io
import tarfile

from contract.bundle import Plan
from contract.safety import check, read_json, regular_file, safe, sha


def with_starter(project, plan):
    if plan.manifest["profile"] != "official":
        return plan
    old = "Cartridges/CometRun/"
    resources = plan.manifest["resources"]
    games = [item for item in resources if item["id"] == "teleos.comet-run"]
    check(len(games) == 1 and games[0]["kind"] == "cartridge" and
          games[0]["destination"] + "/" == old and games[0]["version"] == "4.0.1",
          "unexpected historical Comet Run input")
    root = project / "reference"
    source = root / "CometRun.tar"
    pin = read_json(root / "comet-starter.json")
    release = pin["release"]
    check(pin["format"] == 1 and pin["id"] == games[0]["id"] and release == {
        "version": "5.0.0", "minimumTeleOSVersion": "0.0.0",
        "commit": "91a4250f5a5adeff37ee7ddf550b48f5dfb5940d",
        "bytes": 25999360, "sha256": "3a5c589e907bd6571dc2eed96c9e13233eabdf8c0a318698aef5883fb013e710"
    }, "unexpected Comet Run release")
    data = regular_file(source, release["bytes"])
    check(len(data) == release["bytes"] and sha(data) == release["sha256"], "unreviewed starter package")
    # Never extract a downloaded tar into the filesystem. The digest covers
    # the complete immutable, uncompressed archive, including every header.
    selected = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for entry in archive:
            name = safe(entry.name)
            check(entry.type == tarfile.REGTYPE and entry.mode == 0o644 and name not in selected and
                  0 < entry.size <= len(data) and len(selected) < 512, "unexpected starter file")
            selected[name] = archive.extractfile(entry).read()
    check({key: sha(value) for key, value in selected.items()} == pin["files"], "starter inventory differs")
    check(sha(selected["cover.jpg"]) == sha(plan.files[old + "cover.jpg"]), "unexpected Home cover")
    dest = "Starter/CometRun"
    files = {key: value for key, value in plan.files.items() if not key.startswith(old)}
    files.update({dest + "/" + name: content for name, content in selected.items()})
    current = {**games[0], "version": release["version"], "destination": dest}
    manifest = {**plan.manifest,
                "resources": [current if item is games[0] else item for item in resources],
                "files": {name: sha(content) for name, content in files.items()}}
    return Plan(manifest, files, (*plan.sources, source))
