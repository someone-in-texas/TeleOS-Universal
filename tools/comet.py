"""Apply the reviewed Comet Run development delta to a verified official input.

The Mac reference pin, its staged manifest and every other package stay intact.
Only these six authored files differ from the frozen cartridge.
"""
import json

from contract.bundle import Plan
from contract.safety import checked_files, check, read_json, sha


def with_portable_pilots(project, plan):
    if plan.manifest["profile"] != "official":
        return plan
    prefix = "Cartridges/CometRun/"
    pin = read_json(project / "reference/comet-v1.json")
    check(pin["format"] == 1 and set(pin["files"]) == {
        "cartridge.xml", "site/flight-log.html", "site/game.js", "site/index.html", "site/persistence.js",
        "site/validators/pilot-v1.json"
    }, "unexpected Comet Run delta")
    source = project / "reference/comet-v1"
    changed = checked_files(source, pin["files"])
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    # Preserve the verified input. The output catalog checks the new version
    # independently against the cartridge XML and includes it in the notices.
    resources = plan.manifest["resources"]
    games = [item for item in resources if item["id"] == "teleos.comet-run"]
    check(len(games) == 1 and games[0]["kind"] == "cartridge" and
          games[0]["destination"] + "/" == prefix and games[0]["version"] == pin["baseVersion"],
          "unexpected Comet Run baseline")
    reviewed = [{**item, "version": pin["version"]} if item is games[0] else item for item in resources]
    manifest = {**plan.manifest, "resources": reviewed,
                "files": {name: sha(content) for name, content in files.items()}}
    game = {k[len(prefix):]: v for k, v in manifest["files"].items() if k.startswith(prefix)}
    check(sha(json.dumps(game, sort_keys=True, separators=(",", ":")).encode()) == pin["content"],
          "unexpected Comet Run build")
    return Plan(manifest, files, (*plan.sources, source))
