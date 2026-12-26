"""Apply the reviewed Comet Run development delta to a verified official input.

The Mac reference pin, its staged manifest and every other package stay intact.
Only these five authored files differ from the frozen cartridge.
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
        "cartridge.xml", "site/game.js", "site/index.html", "site/persistence.js", "site/validators/pilot-v1.json"
    }, "unexpected Comet Run delta")
    source = project / "reference/comet-v1"
    changed = checked_files(source, pin["files"])
    files = {**plan.files, **{prefix + path: data for path, data in changed.items()}}
    manifest = {**plan.manifest, "files": {name: sha(content) for name, content in files.items()}}
    game = {k[len(prefix):]: v for k, v in manifest["files"].items() if k.startswith(prefix)}
    check(sha(json.dumps(game, sort_keys=True, separators=(",", ":")).encode()) == pin["content"],
          "unexpected Comet Run build")
    return Plan(manifest, files, (*plan.sources, source))
