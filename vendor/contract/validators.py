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
