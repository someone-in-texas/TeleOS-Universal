"""Return catalog records for the personal profiles admitted by the bundle reader."""
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from resources import VENDOR, verify

verify()
sys.path.insert(0, str(VENDOR))
from contract import manifests
from contract.safety import Invalid
from catalog import profile


def bundled(text):
    raw = text.encode("utf-8")
    try:
        manifests.validate("controller", {"Controller.xml": raw})
    except Invalid:
        return None
    return profile(raw)


if __name__ == "__main__":
    cases = json.loads(sys.stdin.buffer.read())
    print(json.dumps([bundled(text) for text in cases]))
