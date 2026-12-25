"""Read one explicitly selected SDL build. Never run the helper during packaging."""
import json
import re
import struct

from archives import MACHINES, MATRIX, ROOT, machine
from pads import INPUTS, LOCK, digest, read, require

PREFIX = "host/pads/"
MODES = ("virtual", "devices")


def options(parser):
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--virtual-pads", metavar="ID", action="append", help="include a virtual test build by digest")
    flags.add_argument("--device-pads", metavar="ID", action="append", help="include an opt-in hardware build by digest")


def requested(target, args):
    builds = [(mode, key) for mode, keys in (("devices", args.device_pads), ("virtual", args.virtual_pads))
              for key in keys or []]
    if not builds:
        return None
    require(len(builds) == 1 and args.target == target["id"], "use one controller build and one matching target")
    mode, key = builds[0]
    return mode, key, selected(target, mode, key)


def selected(target, mode, identity, *, root=ROOT):
    require(target in MATRIX["targets"] and mode in MODES and isinstance(identity, str)
            and re.fullmatch("[0-9a-f]{64}", identity), "use the controller build's complete digest")
    directory = root / "out" / ("pads-" + identity)
    require(directory.resolve() == directory and directory.is_dir(), "expected direct controller build")
    system = target["platform"]
    name = "teleos-pad.exe" if system == "win32" else "teleos-pad"
    require({f.name for f in directory.iterdir()} == {name, "LICENSE.txt", "helper.json"},
            "unexpected controller build contents")
    manifest = read(directory / "helper.json", 4096)
    require(digest(manifest) == identity, "different controller build")
    license_text = read(directory / "LICENSE.txt", 16384)
    require(digest(license_text) == LOCK["licenseSha256"], "unexpected SDL license")
    binary = read(directory / name, 32 * 1024**2)
    try:
        cpu = machine(binary[:65536], system)
    except (struct.error, ValueError) as error:
        raise ValueError("unrecognized controller executable") from error
    require(cpu == MACHINES[system][1][target["arch"]], "wrong controller architecture")
    inputs = {key: digest(read(root / key, 262144)) for key in INPUTS}
    expected = {"format": 1, "mode": mode, "target": target["id"], "sdl": LOCK["version"],
                "sources": inputs, "binary": digest(binary), "license": digest(license_text)}
    require(manifest == (json.dumps(expected, sort_keys=True, indent=2) + "\n").encode(),
            "controller mode, platform or sources differ from the selected build")
    return {PREFIX + name: binary, PREFIX + "helper.json": manifest, PREFIX + "LICENSE.txt": license_text}


def notice(mode):
    require(mode in MODES, "unknown controller build")
    details = ("Uses a modified, virtual-only driver registry and static API."
               if mode == "virtual" else "Hardware input is optional.")
    return (f"\nController helper · Simple DirectMedia Layer {LOCK['version']}\n"
            f"{details}\nSee host/pads/LICENSE.txt for copyright and license.\n").encode()
