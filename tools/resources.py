"""Verify the offline Platform snapshot before importing its staging code."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

sys.dont_write_bytecode = True
PROJECT = Path(__file__).resolve().parents[1]
VENDOR = PROJECT / "vendor"


def verify(source=None):
    lock = json.loads((PROJECT / "contract.lock.json").read_text(encoding="utf-8"))
    if (lock["format"] != 1 or lock["upstream"] != "https://github.com/someone-in-texas/TeleOS-Platform"
            or not re.fullmatch("[0-9a-f]{40}", lock["revision"]) or not lock["files"]):
        raise ValueError("invalid contract lock")
    found = {}
    if VENDOR.resolve() != VENDOR:
        raise ValueError("linked vendor directory")
    for file in VENDOR.rglob("*"):
        info = file.lstat()
        if file.is_symlink() or getattr(info, "st_file_attributes", 0) & 0x400:
            raise ValueError("linked contract content")
        if stat.S_ISDIR(info.st_mode):
            continue
        name = file.relative_to(VENDOR).as_posix()
        if (name not in lock["files"] or not name.startswith("contract/") or
                not stat.S_ISREG(info.st_mode) or info.st_size > 2 * 1024**2):
            raise ValueError("unexpected contract file")
        found[name] = hashlib.sha256(file.read_bytes()).hexdigest()
    if found != lock["files"]:
        raise ValueError("contract files differ from the reviewed lock")
    if source:
        def git(*args):
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1", GIT_TERMINAL_PROMPT="0")
            return subprocess.check_output(["git", "--no-optional-locks", "-C", source, *args],
                                           env=env, timeout=15, stderr=subprocess.DEVNULL)
        root = Path(git("rev-parse", "--show-toplevel").decode().strip())
        if not root.samefile(source):
            raise ValueError("select an exact Platform Git root")
        names = git("ls-tree", "--name-only", "-r", lock["revision"], "--", "contract").decode().splitlines()
        if set(names) != set(found):
            raise ValueError("Platform source selection differs")
        for name in names:
            if hashlib.sha256(git("cat-file", "blob", lock["revision"] + ":" + name)).hexdigest() != found[name]:
                raise ValueError("Platform source digest differs")
    return lock["revision"]


def main():
    pre = argparse.ArgumentParser(add_help=False)
    pre.add_argument("--verify-source", metavar="PLATFORM", help="also compare to a local pinned Platform commit")
    options, _ = pre.parse_known_args()
    revision = verify(options.verify_source)
    print("Verified offline bundle contract", revision)
    sys.path.insert(0, str(VENDOR))
    from contract import bundle
    parser = argparse.ArgumentParser(description=__doc__, parents=[pre])
    bundle.options(parser, "fork")
    args = parser.parse_args()
    bundle.run(args, bundle.profile(args.profile), bundle.roots(args.root, PROJECT), PROJECT)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError) as error:
        sys.exit(str(error))
    except (OSError, RuntimeError, subprocess.SubprocessError):
        sys.exit("Check the resource paths, lock and permissions.")
