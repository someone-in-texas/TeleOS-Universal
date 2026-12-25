"""Conservative build-time checks for reviewed release inputs."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import unicodedata


class Invalid(ValueError):
    pass


def check(ok, message):
    if not ok:
        raise Invalid(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def unique(pairs):
    value = {}
    for key, item in pairs:
        check(key not in value, "duplicate JSON field")
        value[key] = item
    return value


def read_json(path):
    try:
        data = regular_file(Path(path), limit=2 * 1024**2, unique_link=False)
        return json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as error:
        raise Invalid("invalid JSON document") from error


# These are packaging restrictions. Never use them to migrate installed games.
PRIVATE = {"mycartridges", "mycontrollers", "myshops", "myphotos", "subscriptions",
           "receipts", "profiles", "userdata", "user data", "saves", "captures", "credentials",
           "localcartridges.txt", "repository.json", "settings", "sessions", "cookies", "history",
           "local storage", "indexeddb", "cache", "caches", "node_modules", "__pycache__",
           "build", "out", "temp", "tmp", "logs", "secrets", "private", "thumbs.db"}
SENSITIVE = re.compile(r"(?:^|[._ -])(?:api[ _-]?key|credentials?|secrets?|passwords?|tokens?|"
                       r"id_rsa|id_ed25519|session|savegame|save|receipt|cache|private|backup|"
                       r"workspace\.local|contributor\.local|website\.local)(?:[._ -]|$)", re.I)
RESERVED = re.compile(r"(?:con|aux|prn|nul|com[1-9]|lpt[1-9])(?:\..*)?", re.I)
ALLOWED = frozenset("xml html htm css js mjs json txt md wasm glb gltf bin png webp jpg jpeg svg "
                    "gif avif ico woff woff2 ttf otf ogg m4a mp3 mp4 vtt webm wav".split())


def key(path):
    return unicodedata.normalize("NFKC", path).casefold()


def safe(path):
    check(isinstance(path, str) and 0 < len(path) <= 512, "expected a relative path")
    parts = path.split("/")
    check(len(parts) <= 32, "too many directory levels")
    for part in parts:
        name = key(part)
        check(name and not name.startswith((".", " ", "~"))
              and not name.endswith((".", " ")) and not any(c in name for c in '<>:"/\\|?*%#')
              and not any(unicodedata.category(c).startswith("C") for c in name)
              and len(name.encode("utf-8")) <= 240
              and not RESERVED.fullmatch(name) and name not in PRIVATE and not SENSITIVE.search(name),
              "unsafe, reserved or private path component")
    return path


def allowed_file(path):
    safe(path)
    name = Path(path).name
    check(name in ("LICENSE", "NOTICE") or Path(name).suffix[1:].lower() in ALLOWED,
          "file type is outside the build allowlist")


# Compile the alternatives separately. Literal prefixes let Python skip
# through media without trying every rule at each byte.
_CONTENT = tuple(map(re.compile, (
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    rb"github_pat_[a-zA-Z0-9_]{30,}",
    rb"gh[pousr]_[a-zA-Z0-9]{30,}",
    rb"AKIA[A-Z0-9]{16}",
    rb"/Users/[^/\s]+/",
    rb"/home/[^/\s]+/",
)))
_WINDOWS_HOME = re.compile(rb"[A-Za-z]:\\Users\\[^\\\r\n]+\\")
_ASSIGNMENT = rb'''["']?\s*[:=]\s*["'][^"'\n]{6,}'''
_PREFIXES = {word: re.compile(re.escape(word) + suffix, re.I) for word, suffix in (
    (rb"http", rb"s?://[^\s/<>]{1,200}:[^\s/<>]{1,200}@"),
    (rb"password", _ASSIGNMENT),
    (rb"api", rb"[_-]?key" + _ASSIGNMENT),
    (rb"access", rb"[_-]?token" + _ASSIGNMENT),
    (rb"client", rb"[_-]?secret" + _ASSIGNMENT),
)}
_BLOCK = 1024**2
_OVERLAP = max(map(len, _PREFIXES)) - 1


def check_content(data):
    # These rules are a guard against accidents. Every digest still needs review.
    message = "possible credential or machine-specific content"
    check(not any(pattern.search(data) for pattern in _CONTENT), message)
    if b":\\Users\\" in data:
        check(not _WINDOWS_HOME.search(data), message)
    # Only the URL and assignment rules ignore ASCII case. Fold a bounded
    # window to locate their first word. Always check the full original
    # input there, since the remaining text can cross a window boundary.
    pending = _PREFIXES.copy()
    for start in range(0, len(data), _BLOCK):
        folded = data[start:start + _BLOCK + _OVERLAP].lower()
        for prefix in tuple(pending):
            where = folded.find(prefix)
            if where != -1:
                pattern = pending.pop(prefix)
                check(not pattern.search(data, start + where), message)
        if not pending:
            break


def link_or_reparse(info):
    return stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400


def real_directory(path):
    path = Path(path)
    check(path.is_absolute() and path.resolve() == path and path.is_dir(), "directory is aliased or missing")
    for part in (path, *path.parents):
        check(not link_or_reparse(part.lstat()), "linked directory")


def export_directory(path):
    # Check at each level, including ancestors between a supplied root and a
    # selected package or notice. A repository may use a .git file or folder.
    real_directory(path)
    check(not any(os.path.lexists(path / marker) for marker in
                  (".git", "MyCartridges", "MyControllers", "MyShops", "MyPhotos")),
          "expected a clean export outside working checkouts")
    folded = [key(part) for part in path.parts]
    for i, part in enumerate(folded):
        if part == ".local" and i + 1 < len(folded):
            check(folded[i + 1] not in {"work", "refs", "planning", "cache", "audit"},
                  "cannot stage drafts, references or private storage")


FILE_LIMIT = 128 * 1024**2


def regular_file(path, limit=FILE_LIMIT, unique_link=True):
    return _read_regular(path, path.lstat(), limit, unique_link)


def _read_regular(path, info, limit, unique_link=True):
    check(stat.S_ISREG(info.st_mode) and not link_or_reparse(info) and 0 <= info.st_size <= limit
          and (not unique_link or info.st_nlink == 1), "expected a bounded regular unlinked file")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    fd = os.open(path, flags)
    try:
        opened = os.fstat(fd)
        check(os.path.samestat(info, opened) and opened.st_size == info.st_size
              and stat.S_ISREG(opened.st_mode) and (not unique_link or opened.st_nlink == 1),
              "input changed before read")
        # Use the inspected descriptor directly. Wrapping it in another stream
        # can query the same metadata again. Limit the first read to the file
        # length and allow short reads, then check for growth with one byte.
        data = os.read(fd, info.st_size)
        if len(data) != info.st_size:
            buffer = bytearray(data)
            while len(buffer) < info.st_size:
                chunk = os.read(fd, min(1024 * 1024, info.st_size - len(buffer)))
                check(chunk, "input changed during read")
                buffer.extend(chunk)
            data = bytes(buffer)
        check(not os.read(fd, 1), "input changed during read")
        return data
    finally:
        os.close(fd)


def checked_files(root, approved):
    """Reject even empty extra directories. Read data once and pin the bytes in memory."""
    real_directory(root)
    expected_dirs = {str(p.as_posix()) for f in approved for p in Path(f).parents if p != Path(".")}
    seen = {}
    total = 0

    def walk(folder, prefix):
        nonlocal total
        export_directory(folder)
        for child in folder.iterdir():
            name = safe(prefix + child.name)
            info = child.lstat()
            check(not link_or_reparse(info), "linked input")
            if stat.S_ISDIR(info.st_mode):
                check(name in expected_dirs, "unapproved input directory")
                walk(child, name + "/")
            else:
                allowed_file(name)
                check(name in approved, "unapproved input file")
                total += info.st_size
                check(total <= 512 * 1024**2, "resource exceeds build budget")
                data = _read_regular(child, info, FILE_LIMIT)
                check(sha(data) == approved[name], "content changed for " + name)
                check_content(data)
                seen[name] = data
    walk(root, "")
    check(set(seen) == set(approved), "approved file missing or wrong case")
    return seen
