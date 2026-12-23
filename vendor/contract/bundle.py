"""One staging implementation, shared byte-for-byte with Universal."""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

from . import manifests, schema
from .safety import (Invalid, allowed_file, check, check_content, checked_files, export_directory, key,
                     read_json, real_directory, regular_file, safe, sha)

BASE = Path(__file__).resolve().parent
KINDS = {"cartridge": "Cartridges", "controller": "Controllers", "shop": "Shops"}
OFFICIAL = BASE / "profiles/official.json"
MAX_TOTAL = 768 * 1024**2


def profile(name):
    path = BASE / "profiles" / (name + ".json") if name in ("official", "fork", "minimal") else Path(name)
    check(not path.is_symlink() and path.resolve() == path.absolute(), "profile must be a direct regular file")
    document = read_json(path)
    schema.validate(read_json(BASE / "profile.schema.json"), document)
    return document


def roots(args, project=BASE.parent):
    result = {"fixtures": BASE / "fixtures"}
    for entry in args:
        label, sep, value = entry.partition("=")
        check(sep and value and re.fullmatch("[a-z][a-z0-9-]{0,63}", label)
              and label not in result, "use distinct NAME=PATH roots")
        path = Path(value).expanduser().absolute()
        export_directory(path)
        check(not any(key(p) in {"mycartridges", "mycontrollers", "myshops", "myphotos", "subscriptions",
                                  "captures", ".git", "settings", "credentials", "receipts", "saves",
                                  "node_modules", "cache", "caches", ".cache", "dist", "build", "out"}
                      for p in path.parts),
              "private or cache root")
        # External inputs must be exports. This also excludes subdirectories of
        # personal checkouts and nested draft repositories.
        for directory in (path, *path.parents):
            if directory == project:
                break
            check(not os.path.lexists(directory / ".git"), "do not stage from a working checkout")
        check(not any(directory == path or directory in path.parents for directory in
                      (project / ".local/work", project / ".local/refs", project / "out")),
              "do not stage drafts, references or generated output")
        result[label] = path
    return result


def selected(root, path):
    """Traverse exact spellings even on a case-insensitive host."""
    for part in safe(path).split("/"):
        check(key(part) != "dist", "use an explicit package export, not a build directory")
        export_directory(root)
        check(part in os.listdir(root), "missing or wrong-case input")
        root = root / part
        check(not root.is_symlink(), "linked source path")
    if root.is_dir():
        export_directory(root)
    return root


def collision_check(names):
    paths, dirs = set(), {}
    for path in names:
        parent = ""
        for segment in safe(path).split("/")[:-1]:
            parent += ("/" if parent else "") + segment
            canonical = key(parent)
            check(canonical not in paths and dirs.setdefault(canonical, parent) == parent,
                  "ambiguous file or directory spelling")
        canonical = key(path)
        check(canonical not in dirs and canonical not in paths, "case-insensitive destination collision")
        paths.add(canonical)


@dataclass
class Plan:
    manifest: dict
    files: dict
    sources: tuple

    @property
    def content(self):
        return (json.dumps(self.manifest, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode()


def plan(document, inputs):
    schema.validate(read_json(BASE / "profile.schema.json"), document)
    official = read_json(OFFICIAL)
    approved = {item["id"]: item for item in official["resources"]}
    if document["id"] == "official":
        check(document == official, "give forks their own profile ID")
    items, notices = document["resources"], document["notices"]
    ids = [r["id"] for r in items + notices]
    check(len(ids) == len(set(ids)), "duplicate resource or notice identifier")
    check({name for r in items for name in r["notices"]} == {n["id"] for n in notices},
          "missing or unused notice")
    check({item["root"] for item in items + notices} <= inputs.keys(), "missing explicit input root")
    collision_check([item["destination"] for item in items + notices])

    files, packages, identities, sources = {}, [], set(), []
    total = 0
    for item in sorted(items, key=lambda i: i["id"]):
        kind, name, dest = item["kind"], item["id"], item["destination"]
        check(dest.split("/")[0] == KINDS[kind] and dest.count("/") == 1, "invalid package destination")
        if name in approved or item["root"] == "mac":
            check(item == approved.get(name), "official identity or source differs from reviewed selection")
            check(all(n in notices for n in official["notices"]), "missing reviewed notices")
        collision_check(item["files"])
        for path in item["files"]:
            allowed_file(path)
        if kind == "controller":
            check(set(item["files"]) == {"Controller.xml"}, "only controller XML is shipped")
        root = selected(inputs[item["root"]], item["source"])
        sources.append(root)
        data = checked_files(root, item["files"])
        identity, version = manifests.validate(kind, data, identities)
        check(identity == name and (version or "unversioned") == item["version"], "manifest identity or version mismatch")
        total += sum(map(len, data.values()))
        check(total <= MAX_TOTAL, "bundle exceeds build budget")
        packages.append({k: item[k] for k in ("id", "kind", "version", "destination", "notices")})
        for path, content in data.items():
            files[dest + "/" + path] = content

    for item in notices:
        dest, source = item["destination"], item["source"]
        check(dest.startswith("Legal/") and dest.count("/") == 1, "invalid notice destination")
        for value in (source, dest):
            check(re.fullmatch(r"(?:LICENSE|NOTICE|COPYING)(?:[-_.][a-zA-Z0-9_-]+)?(?:\.(?:md|txt))?",
                               Path(value).name), "expected a license or notice")
        src = selected(inputs[item["root"]], source)
        sources.append(src)
        real_directory(src.parent)
        content = regular_file(src, limit=1024**2)
        check(content.strip() and sha(content) == item["sha256"], "missing or changed notice")
        check_content(content)
        files[dest] = content

    collision_check(files)
    manifest = {"format": 1, "profile": document["id"], "resources": packages,
                "notices": {n["id"]: n["destination"] for n in notices},
                "files": {path: sha(content) for path, content in sorted(files.items())}}
    return Plan(manifest, files, tuple(sources))


def show_changes(before, after):
    old, new = before["files"], after["files"]
    for name in sorted(set(old) | set(new)):
        safe(name)
        if old.get(name) != new.get(name):
            print("+" if name not in old else "-" if name not in new else "~", name,
                  old.get(name, "absent"), "→", new.get(name, "absent"))


def stage(selection, output):
    """Publish a fully verified new tree. Never remove an earlier generation."""
    output = Path(output).absolute()
    check(output.resolve() == output and not os.path.lexists(output), "choose a fresh, unlinked output")
    for source in selection.sources:
        check(source != output and source not in output.parents and output not in source.parents,
              "output overlaps input")
    real_directory(output.parent)
    temp = Path(tempfile.mkdtemp(prefix=".staging-", dir=output.parent))
    try:
        inventory = dict(selection.files)
        inventory["manifest.json"] = selection.content
        for name, content in sorted(inventory.items()):
            target = temp / safe(name)
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as handle:
                handle.write(content)
        for name, data in inventory.items():
            check(sha(regular_file(temp / name)) == sha(data), "staging verification failed")
        check(not os.path.lexists(output), "output appeared during staging")
        temp.rename(output)
    finally:
        if temp.exists():
            shutil.rmtree(temp)


def options(parser, default):
    parser.add_argument("action", choices=("validate", "list", "stage"))
    parser.add_argument("--profile", default=default, help="official, fork, minimal or a complete JSON profile path")
    parser.add_argument("--root", action="append", default=[], help="explicit NAME=PATH input directory")
    parser.add_argument("--compare", help="compare against a previous manifest.json")
    parser.add_argument("--out", help="fresh folder name under out/ (default uses profile and digest)")


def run(args, document, inputs, project):
    selection = plan(document, inputs)
    identifier = sha(selection.content)
    print(document["id"], len(selection.files), "files including notices, manifest SHA-256", identifier)
    if args.compare:
        old = read_json(args.compare)
        check(isinstance(old, dict) and old.get("format") == 1 and isinstance(old.get("files"), dict)
              and all(isinstance(v, str) and re.fullmatch("[0-9a-f]{64}", v) for v in old["files"].values()),
              "invalid comparison manifest")
        show_changes(old, selection.manifest)
    if args.action == "list":
        print(selection.content.decode(), end="")
    if args.action == "stage":
        label = args.out or (document["id"] + "-" + identifier[:16])
        check(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}", label) and safe(label), "unsafe output name")
        output = project / "out" / label
        check(output.parent.resolve() == output.parent, "output parent is aliased")
        check(not os.path.lexists(output.parent / ".git"), "unexpected repository in output directory")
        check(not any(p in output.parents for p in selection.sources), "output overlaps source")
        output.parent.mkdir(exist_ok=True)
        stage(selection, output)
        print("Staged", output.relative_to(project))
    return selection
