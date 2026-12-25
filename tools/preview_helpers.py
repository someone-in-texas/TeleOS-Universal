"""Package explicitly selected first-party desktop helpers without executing them."""
from hashlib import sha256
import json
import re
import struct

from archives import MACHINES, MATRIX, ROOT, machine
from native_helper import read
from preview_layout import check

SOURCES = {"channel": "channels.c", "power": "power.c"}


def digest(data):
    return sha256(data).hexdigest()


def options(parser):
    for kind in SOURCES:
        parser.add_argument(f"--{kind}-helper", metavar="ID", action="append",
                            help=f"include a local {kind} build by digest")


def requested(target, args, *, root=ROOT):
    services = {}
    for kind in SOURCES:
        keys = getattr(args, kind + "_helper")
        if keys:
            check(len(keys) == 1 and args.target == target["id"],
                  f"use one {kind} build and one matching target")
            services[kind] = keys[0], selected(target, kind, keys[0], root=root)
    return services


def selected(target, kind, identity, *, root=ROOT):
    check(target in MATRIX["targets"] and kind in SOURCES and isinstance(identity, str)
          and re.fullmatch("[a-f0-9]{64}", identity), "use the full desktop helper build digest")
    system = target["platform"]
    name = "teleos-" + kind + (".exe" if system == "win32" else "")
    folder = root / "out" / (kind + "-" + identity)
    check(folder.resolve() == folder and folder.is_dir() and
          {p.name for p in folder.iterdir()} == {name, "helper.json"}, "unexpected desktop helper contents")
    manifest = read(folder / "helper.json", 1024)
    check(digest(manifest) == identity, "different desktop helper build")
    source = read(root / "native" / SOURCES[kind], 65536)
    binary = read(folder / name, 2 * 1024**2)
    try:
        cpu = machine(binary[:65536], system)
    except (struct.error, ValueError) as error:
        raise ValueError("unrecognized desktop helper executable") from error
    check(cpu == MACHINES[system][1][target["arch"]], "wrong desktop helper architecture")
    expected = {"format": 1, "target": target["id"], "source": digest(source), "binary": digest(binary)}
    check(manifest == (json.dumps(expected, sort_keys=True, indent=2) + "\n").encode(),
          "desktop helper target, source or executable differs from the selected build")
    return {f"host/{kind}/{name}": binary, f"host/{kind}/helper.json": manifest}
