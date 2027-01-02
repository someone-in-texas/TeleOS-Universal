"""Release admission for an intentionally bounded subset of TeleOS format 1.

This is a packaging check. Mac's runtime specifications remain authoritative.
Files are already captured, so no XML reference can cause a disk or network read.
"""
from datetime import date
import re
import unicodedata
from xml.etree import ElementTree as ET

from .safety import Invalid, check, safe, sha
from . import source_moves, validators

MANIFEST = {"cartridge": "cartridge.xml", "controller": "Controller.xml", "shop": "TeleOS-Shop.xml"}
LIMITS = {"cartridge": 8 * 1024**2, "controller": 65536, "shop": 262144}
BUILTINS = {
    "teleos.switch-pro": "02273f6dc72691d866a9637f5f0dbc525f95b5843e381bbb303e12567da96444",
    "teleos.horipad": "33344323dbaccaa187af2fccaefa1e22ba2228c69bb019f5dcb7c52022e181c9",
}
# Preserve the frozen Mac reference while admitting reviewed 3.0 catalogs.
GALLERY = {
    "1.2.0": "b318853b366a370960ce736dd330f2c5038328df0bacd34b69f634efacecc857",
    "1.2.1": "4d267e6694464052a7719f3bf71b7255686cd6e75290cc682ef496fb2d197608",
    "1.2.2": "332a852eb11746e38283e3b41b862992fca617e25747386c969a12cda69862f6",
    "1.2.3": "5bd557d70aa7d1b3fd20d6fa81d7f3e4b35ec460704f4835ad76161120dc08af",
    "1.2.8": "9bf8d6e204a53cc65a162a78a1e76261a4ce8c80bde2e4aa84e3e0df67dd3677",
    "1.2.12": "27cda31fcfff2cb0d57e8e57a52cb112d409c89100276a1f5af72a27356917f4",
}
GALLERY_MOVES = {
    "1.2.8": "0878a11037a2d3399693a127687902bf0db49a28842c8de54316bba232d83bca",
    "1.2.12": "0878a11037a2d3399693a127687902bf0db49a28842c8de54316bba232d83bca",
}
BUTTONS = "south east west north leftShoulder rightShoulder leftTrigger rightTrigger view menu leftStick rightStick up down left right".split()
AXES = ["leftX", "leftY", "rightX", "rightY"]
DECLARATION = re.compile(
    r"""^<\?xml\s+version\s*=\s*["']1\.0["'](?:\s+encoding\s*=\s*["'](?i:utf-8)["'])?"""
    r"""(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>""")


def plain(text):
    return not any(unicodedata.category(char) in ("Cc", "Cf", "Zl", "Zp") for char in text)


def parse(data, kind):
    check(0 < len(data) <= LIMITS[kind], "manifest size")
    try:
        text = data.decode("utf-8-sig")
        declaration = DECLARATION.match(text[:256])
        body = text[declaration.end():] if declaration else text
        check("\0" not in text and not re.search(r"<!\s*(?:DOCTYPE|ENTITY|\[CDATA)|<\?|\bxmlns\s*[:=]",
                                                 body, re.I), "expected UTF-8 XML 1.0 without extensions")
        root = ET.fromstring(text)
    except (UnicodeError, ET.ParseError) as exc:
        raise Invalid("malformed XML") from exc
    check(root.tag == kind and root.get("format" if kind == "shop" else "schema") == "1",
          "unexpected manifest root or version")
    stack, count = [(root, 1)], text.count("<!--")
    while stack:
        node, depth = stack.pop()
        count += 1
        check(count <= 4096 and depth <= 16, "manifest structure exceeds budget")
        check(len(node.attrib) <= 32 and all(len(k.encode()) <= 64 for k in (node.tag, *node.attrib)),
              "manifest names or attributes exceed budget")
        stack.extend((child, depth + 1) for child in node)
    return root


def shape(node, attrs="", children="", repeat=""):
    check(set(node.attrib) <= set(attrs.split()), "unexpected attributes on " + node.tag)
    check(all(v and v == v.strip() and plain(v) for v in node.attrib.values()), "invalid XML field")
    check(not (node.text or "").strip(), "unexpected text on " + node.tag)
    seen = set()
    for child in node:
        check(child.tag in children.split() and not (child.tail or "").strip(), "unexpected child on " + node.tag)
        check(child.tag not in seen or child.tag in repeat.split(), "duplicate " + child.tag)
        seen.add(child.tag)


def field(root, tag, limit, required=False):
    node = root.find(tag)
    if node is None:
        check(not required, "missing " + tag)
        return None
    value = node.text or ""
    if tag != "folder":
        value = value.strip(" \t\r\n")
    check(not node.attrib and not len(node) and 0 < len(value) <= limit and plain(value), "invalid " + tag)
    return value


def identifier(value, dotted=False):
    check(value and len(value) <= 120 and (not dotted or "." in value) and all(
        re.fullmatch(r"[a-z][a-z0-9-]{0,62}", label) and not label.endswith("-")
        for label in value.split(".")), "invalid identifier")
    return value


def numeric(value):
    check(value and re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){0,2}"
                                 r"(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?"
                                 r"(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?", value),
          "invalid numeric version")
    pre = value.split("+")[0].partition("-")[2]
    check(all(not re.fullmatch(r"0[0-9]+", p) for p in pre.split(".")), "invalid prerelease")


def policy(root, version, policy):
    check(policy in (None, "commit", "version", "release"), "unknown update policy")
    if policy in ("version", "release"):
        numeric(version)
    minimum = field(root, "minimumTeleOSVersion", 32)
    if minimum:
        numeric(minimum)
    repo = field(root, "repository", 240)
    if repo:
        source = repo.lower().removesuffix("/").removesuffix(".git")
        match = re.fullmatch(r"https://github\.com/([a-z0-9-]{1,39})/([a-z0-9_.-]{1,100})", source)
        check(repo.isascii() and match and not match[1].startswith("-") and not match[1].endswith("-")
              and "--" not in match[1] and not match[2].startswith(".")
              and not match[2].endswith((".", ".git")), "invalid GitHub repository")


def parse_number(value, name):
    # ControllerProfile reads the sign after the optional radix prefix.
    # Cartridge callers separately require decimal digits.
    check(re.fullmatch(r"[+-]?[0-9]{1,8}|0[xX][+-]?[A-Fa-f0-9]{1,6}", value), "invalid number " + name)
    return int(value[2:], 16) if value[:2].lower() == "0x" else int(value, 10)


def number(node, name, low, high, default=None):
    n = parse_number(node.get(name, str(default)), name)
    check(low <= n <= high, "out of range " + name)
    return n


def cartridge(root, files, shop_listing=False):
    shape(root, "schema id", "title version developer updated genre description controls players runtime "
          "developerLog icon input updatePolicy repository minimumTeleOSVersion portableSaves")
    identity = identifier(root.get("id"))
    field(root, "title", 80, True)
    version = field(root, "version", 32)
    policy(root, version, field(root, "updatePolicy", 16))
    for name, limit in (("developer", 100), ("genre", 40), ("description", 480), ("controls", 360)):
        field(root, name, limit)
    updated = field(root, "updated", 10)
    if updated:
        try:
            check(date.fromisoformat(updated).isoformat() == updated, "invalid updated date")
        except ValueError as error:
            raise Invalid("invalid updated date") from error
    runtime = root.find("runtime")
    check(runtime is not None and runtime.get("type") == "web", "missing web runtime")
    shape(runtime, "type root entry network suspension viewportWidth")
    check(runtime.get("network", "offline") in ("offline", "https") and
          runtime.get("suspension", "managed") in ("managed", "cooperative"), "invalid runtime policy")
    if "viewportWidth" in runtime.attrib:
        check(runtime.get("viewportWidth").isdecimal(), "invalid viewport")
        number(runtime, "viewportWidth", 640, 3840)
    site = runtime.get("root", ".")
    base = "" if site == "." else safe(site) + "/"
    saves = root.find("portableSaves")
    if saves is not None:
        shape(saves, "api model slots schema validator")
        validators.declaration(saves.attrib)
        validators.validator(files.get(base + safe(saves.get("validator")), b""))
    migration = files.get(base + "teleos-save-migration.json")
    if migration is not None:
        check(saves is not None, "save migration requires portableSaves")
        validators.migration(migration, int(saves.get("slots")))
    entry = runtime.get("entry", "index.html")
    pages = [entry]
    log = root.find("developerLog")
    if log is not None:
        shape(log, "src")
        pages.append(log.get("src", ""))
    for name in pages:
        check(safe(name).lower().endswith((".html", ".htm")) and files.get(base + name),
              "missing or invalid HTML page")
    check(len(set(pages)) == len(pages), "log and game entry must differ")
    players = root.find("players")
    if players is not None:
        shape(players, "min max")
        check(all(v.isdecimal() for v in players.attrib.values()), "invalid player range")
        number(players, "max", number(players, "min", 1, 4, 1), 4, 1)
    inputs = root.find("input")
    if inputs is not None:
        shape(inputs, "controllerPanel gamepads windowedOnly")
        check(inputs.get("gamepads", "standard") in ("standard", "horipad-native"), "invalid gamepad format")
    icon = root.find("icon")
    if icon is not None:
        shape(icon, "src")
        path = safe(icon.get("src", ""))
        image = files.get(path, b"")
        limit = 4 if shop_listing else 5
        check(0 < len(image) <= limit * 1024**2 and
              ((path.lower().endswith(".png") and image.startswith(b"\x89PNG\r\n\x1a\n")) or
               (path.lower().endswith((".jpg", ".jpeg")) and image.startswith(b"\xff\xd8\xff")) or
               (path.lower().endswith(".webp") and image.startswith(b"RIFF") and image[8:12] == b"WEBP")),
              "invalid local icon")
    return identity, version


def report(node):
    shape(node, "id bytes", "button hat trigger axis", "button hat trigger axis")
    rid = number(node, "id", 0, 255)
    size = number(node, "bytes", 2 if rid else 1, 512)
    check(len(node), "empty report")
    used = [0] * size
    if rid:
        used[0] = 255
    mapped = set()
    for control in node:
        pos = number(control, "byte", 0, size - 1)
        name = control.get("name")
        names, mask, width = {name}, 255, 1
        if control.tag == "button":
            shape(control, "name byte bit")
            check(name in BUTTONS + ["home", "capture"], "unknown button")
            mask = 1 << number(control, "bit", 0, 7)
        elif control.tag == "hat":
            shape(control, "byte shift first")
            names = set(BUTTONS[12:])
            mask = 15 << number(control, "shift", 0, 4, 0)
            number(control, "first", 0, 1, 0)
        elif control.tag == "trigger":
            shape(control, "name byte min max")
            check(name in BUTTONS[6:8] and number(control, "min", 0, 255, 0) <
                  number(control, "max", 0, 255, 255), "invalid trigger")
        else:
            shape(control, "name byte format min center max invert")
            fmt = control.get("format", "")
            check(name in AXES and fmt in ("u8", "s8", "u16le", "s16le", "u16be", "s16be")
                  and control.get("invert", "false") in ("false", "true"), "invalid axis")
            width = 1 if fmt.endswith("8") else 2
            count = 1 << (width * 8)
            minimum = 0 if fmt.startswith("u") else -count // 2
            maximum = minimum + count - 1
            lo = number(control, "min", minimum, maximum, minimum)
            hi = number(control, "max", minimum, maximum, maximum)
            number(control, "center", lo + 1, hi - 1, (lo + hi + 1) // 2)
        check(mapped.isdisjoint(names), "duplicate control")
        mapped.update(names)
        for i in range(pos, pos + width):
            check(i < size and not (used[i] & mask), "overlapping or out-of-range report bits")
            used[i] |= mask


def controller_label(value, limit=120):
    # Counting NFC code points gives a conservative limit for Swift
    # characters without rewriting the text that goes to the device.
    normalized = unicodedata.normalize("NFC", value)
    check(0 < len(normalized) <= limit and len(value.encode()) <= 4 * limit, "invalid controller label")
    return normalized


def controller(root, files, identities):
    identity = identifier(root.get("id"), True)
    version, driver, name = root.get("version"), root.get("driver"), root.get("name", "")
    builtin = BUILTINS.get(identity) == sha(files[MANIFEST["controller"]])
    check(len(identity) <= 96 and (builtin or not identity.startswith("teleos.")), "reserved profile")
    controller_label(name, 64)
    check(len(name.encode()) <= 240 and "/" not in safe(name), "bad controller name")
    # The game-facing label is limited to 160 UTF-16 code units.
    prefix = 10 if driver == "hid" else 0
    check(len(name.encode("utf-16-le")) <= (160 - prefix) * 2, "controller name exceeds the frame limit")
    check(version and len(version) <= 24 and root.get("layout") in ("standard", "switch"), "profile fields")
    check(builtin or driver in ("gamecontroller", "hid"), "unapproved driver")
    controls = "buttons axes" if driver == "gamecontroller" else "device" if builtin else "device report"
    shape(root, "schema id name version driver layout updatePolicy",
          "match repository minimumTeleOSVersion " + controls, "match")
    policy(root, version, root.get("updatePolicy"))
    matches = root.findall("match")
    count = sum(key[0] in ("vendor", "category") for key in identities)
    check(count + len(matches) <= 256, "too many controller matches across profiles")
    pending = set()
    for match in matches:
        shape(match, "vendor category")
        check(len(match.attrib) == 1, "expected one vendor or category per match")
        kind, value = next(iter(match.attrib.items()))
        key = (kind, controller_label(value))
        check(key not in identities and key not in pending, "ambiguous match")
        pending.add(key)
    if driver == "gamecontroller":
        check(matches, "missing controller match")
        for tag, labels in (("buttons", BUTTONS + ["capture"]), ("axes", AXES)):
            mapping = root.find(tag)
            if mapping is None:
                continue
            shape(mapping, " ".join(labels))
            used = set()
            for dest in labels:
                source = mapping.get(dest, dest)
                if tag == "axes":
                    source = source.removeprefix("-")
                elif source == "none":
                    continue
                check(source in labels and source not in used and (dest == "capture" or source != "capture"),
                      "invalid or duplicate mapping")
                used.add(source)
    else:
        device = root.find("device")
        check(device is not None, "missing device")
        shape(device, "vendorID productID product transport usage")
        key = (number(device, "vendorID", 1, 65535), number(device, "productID", 0, 65535),
               controller_label(device.get("product", "")), device.get("transport"))
        check(key[3] in ("USB", "Bluetooth", "Bluetooth Low Energy")
              and device.get("usage") in ("gamepad", "joystick") and key not in identities,
              "invalid or duplicate device identity")
        pending.add(key)
        if not builtin:
            check(root.find("report") is not None, "missing HID report")
            report(root.find("report"))
    identities.update(pending)
    return identity, version


def shop(root, files):
    identity = identifier(field(root, "id", 120, True), True)
    version = field(root, "version", 32, True)
    numeric(version)
    for name, limit in (("name", 80), ("publisher", 100), ("description", 480)):
        field(root, name, limit, True)
    if identity == "org.teleos.game-gallery":
        # Only the reviewed catalog is eligible. Never resolve its listed packages.
        check(sha(files[MANIFEST["shop"]]) == GALLERY.get(version), "unreviewed Gallery catalog")
        moves = files.get(source_moves.FILENAME)
        check((sha(moves) if moves is not None else None) == GALLERY_MOVES.get(version),
              "unreviewed or missing Gallery source history")
        if moves is not None:
            rows = {}
            for item in root.findall("collection/cartridge"):
                key = item.get("id")
                row = rows.setdefault(key, {"kind": "cartridge", "id": key})
                row.update(url=item.findtext("repository"), commit=item.findtext("commit"))
                if item.find("identity") is not None:
                    row.update(item.find("identity").attrib)
                if item.find("subdirectory") is not None:
                    row.update(subdirectory=item.findtext("subdirectory"))
            try:
                source_moves.validate(moves, identity, rows.values())
            except ValueError as error:
                raise Invalid(str(error)) from error
        return identity, version
    check(source_moves.FILENAME not in files, "local folder bundles cannot declare repository moves")
    shape(root, "format", "id name publisher version description collection updatePolicy", "collection")
    policy(root, version, field(root, "updatePolicy", 16))
    groups = root.findall("collection")
    check(1 <= len(groups) <= 32, "invalid collection count")
    sources, folders, labels = {}, {}, set()
    count = xml_bytes = 0
    for group in groups:
        shape(group, "name", "cartridge controller", "cartridge controller")
        label = group.get("name", "").casefold()
        check(0 < len(label) <= 80 and label not in labels and len(group), "invalid shelf")
        labels.add(label)
        for listing in group:
            count += 1
            shape(listing, "id", "folder")
            folder = safe(field(listing, "folder", 240, True))
            child_id = identifier(listing.get("id"))
            check(count <= 512 and child_id != identity and
                  sources.setdefault(child_id, (folder, listing.tag)) == (folder, listing.tag)
                  and len(sources) <= 128, "conflicting or excessive listings")
            if folder in folders:
                check(folders[folder] == child_id, "conflicting folder identity")
                continue
            folders[folder] = child_id
            package = {k[len(folder) + 1:]: v for k, v in files.items() if k.startswith(folder + "/")}
            check(set(MANIFEST.values()) & package.keys() == {MANIFEST[listing.tag]},
                  "expected one unambiguous package per folder")
            xml_bytes += len(package[MANIFEST[listing.tag]])
            check(xml_bytes <= 16 * 1024**2, "shop manifest budget exceeded")
            actual, _ = validate(listing.tag, package, shop_listing=True)
            check(actual == child_id and actual not in BUILTINS, "wrong shop package identity")
    return identity, version


def validate(kind, files, identities=None, shop_listing=False):
    check(kind in MANIFEST and MANIFEST[kind] in files, "missing manifest with exact spelling")
    root = parse(files[MANIFEST[kind]], kind)
    if kind == "cartridge":
        return cartridge(root, files, shop_listing)
    if kind == "controller":
        return controller(root, files, identities if identities is not None else set())
    return shop(root, files)
