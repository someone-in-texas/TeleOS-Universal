"""Offline admission of a portableSaves API 1 data-only validator."""
import json
import math
import re

from .safety import check, Invalid, unique


def validator(data):
    check(0 < len(data) <= 128 * 1024, "missing or oversized save validator")
    try:
        schema = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError, UnicodeError) as error:
        raise Invalid("invalid save validator") from error

    def finite(n):
        return type(n) in (int, float) and abs(n) < 2**53 and math.isfinite(n)

    def visit(x, depth=0):
        if type(x) in (int, float):
            check(finite(x), "invalid validator number")
        if isinstance(x, str):
            check(not any(0xd800 <= ord(c) <= 0xdfff or 0xfdd0 <= ord(c) <= 0xfdef or
                          (ord(c) & 65535) >= 65534 for c in x), "invalid validator string")
        if isinstance(x, (list, dict)):
            check(depth < 32, "validator too deep")
            if isinstance(x, dict):
                for key in x:
                    visit(key, depth)
                    check(len(key.encode()) <= 256, "validator key too long")
                x = x.values()
            for v in x:
                visit(v, depth + 1)

    def bounded(n):
        return type(n) is int and 0 <= n < 2**31

    count = 0

    def rule(r):
        nonlocal count
        count += 1
        check(count <= 4096 and type(r) is dict, "invalid validator rule")
        kind = r.get("type")
        if isinstance(kind, list):
            check(len(kind) == 2 and kind.count("null") == 1, "invalid nullable rule")
            kind = next(k for k in kind if k != "null")
        allowed = {"type", "enum", "const"}
        if "enum" in r:
            values = r["enum"]
            check(type(values) is list and len(values) and
                  len({json.dumps(v, sort_keys=True) for v in values}) == len(values), "invalid enum")
        if kind == "object":
            allowed.update(("additionalProperties", "required", "properties"))
            fields, required = r.get("properties"), r.get("required", [])
            check(type(fields) is dict and r.get("additionalProperties") is False and
                  type(required) is list and all(type(k) is str and k in fields for k in required)
                  and len(set(required)) == len(required), "open or invalid object rule")
            for child in fields.values():
                rule(child)
        elif kind in ("array", "string"):
            unit = "Items" if kind == "array" else "Length"
            allowed.update(("min" + unit, "max" + unit))
            low, high = r.get("min" + unit, 0), r.get("max" + unit)
            check(bounded(low) and bounded(high) and low <= high, "unbounded array or string")
            if kind == "array":
                allowed.add("items")
                rule(r.get("items"))
        elif kind in ("number", "integer"):
            allowed.update(("minimum", "maximum"))
            check(all(finite(r[k]) for k in ("minimum", "maximum") if k in r) and
                  r.get("minimum", -math.inf) <= r.get("maximum", math.inf), "invalid numeric bounds")
        else:
            check(kind in ("boolean", "null"), "unknown validator type")
        check(r.keys() <= allowed, "unsupported save validator keyword")

    visit(schema)
    check(type(schema) is dict and schema.get("type") == "object", "expected object validator")
    rule(schema)


def declaration(attributes):
    check(set(attributes) == set("api model slots schema validator".split()) and attributes["api"] == "1" and
          attributes["model"] in ("independent", "shared"), "unsupported save declaration")
    for name, limit in (("slots", 1 if attributes["model"] == "shared" else 32), ("schema", 2**31 - 1)):
        value = attributes[name]
        check(re.fullmatch("[1-9][0-9]{0,9}", value) and int(value) <= limit, "invalid save " + name)


def migration(data, slots):
    """Validate the optional runtime data file without executing the game."""
    check(0 < len(data) <= 32 * 1024, "missing or oversized save migration")
    try:
        spec = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError, UnicodeError) as error:
        raise Invalid("invalid save migration") from error

    def number(n, low, high):
        return type(n) in (float, int) and low <= n <= high and int(n) == n

    def field(value):
        return isinstance(value, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,31}", value)

    check(isinstance(spec, dict) and spec.keys() == {"version", "slots"} and
          number(spec["version"], 1, 1) and isinstance(spec["slots"], list) and
          1 <= len(spec["slots"]) <= slots, "unsupported save migration")
    assigned, names = set(), set()
    required = {"slot", "keys", "versions", "maxBytes"}
    for row in spec["slots"]:
        check(isinstance(row, dict) and required <= row.keys() <= required | {"wrapped", "receipt", "labels"} and
              number(row["slot"], 1, slots) and row["slot"] not in assigned and
              number(row["maxBytes"], 1, 8 * 1024**2) and isinstance(row["keys"], list) and
              1 <= len(row["keys"]) <= 4, "invalid save migration slot")
        assigned.add(row["slot"])
        for key in row["keys"] + ([row["receipt"]] if "receipt" in row else []):
            check(isinstance(key, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", key) and
                  key not in names, "invalid or repeated storage key")
            names.add(key)
        if "labels" in row:
            labels = row["labels"]
            check(isinstance(labels, list) and len(labels) == len(row["keys"]) and
                  all(isinstance(s, str) and s.strip() and len(s) <= 32 and
                      not re.search(r"[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]", s)
                      and not any(0xd800 <= ord(c) <= 0xdfff or 0xfdd0 <= ord(c) <= 0xfdef or
                                  (ord(c) & 65535) >= 65534 for c in s) for s in labels),
                  "invalid save migration labels")
        versions = row["versions"]
        check(("wrapped" not in row or field(row["wrapped"])) and
              isinstance(versions, dict) and 1 <= len(versions) <= 4 and
              all(field(k) and number(v, 0, 2**31 - 1) for k, v in versions.items()),
              "invalid save migration version limit")
