"""Offline evaluator for the small JSON Schema subset used by the contract."""
import re
from .safety import check

SUPPORTED = {"$schema", "title", "$defs", "$ref", "type", "required", "additionalProperties",
             "properties", "const", "enum", "minLength", "maxLength", "pattern", "minItems", "maxItems",
             "uniqueItems", "items", "minProperties", "maxProperties", "propertyNames", "minimum",
             "maximum"}


def validate(schema, value):
    def visit(rule, item, path):
        check(not (rule.keys() - SUPPORTED), "unsupported schema keyword")
        if "$ref" in rule:
            name = rule["$ref"].removeprefix("#/$defs/")
            check(name in schema["$defs"], "unknown schema definition")
            visit(schema["$defs"][name], item, path)
        msg = "invalid field " + path
        if "const" in rule:
            check(type(rule["const"]) is type(item) and rule["const"] == item, msg)
        if "enum" in rule:
            check(item in rule["enum"], msg)
        if "type" in rule:
            expected = {"string": str, "integer": int, "object": dict, "array": list, "boolean": bool}
            check(type(item) is expected[rule["type"]], msg)
        if isinstance(item, str):
            check(rule.get("minLength", 0) <= len(item) <= rule.get("maxLength", len(item)), msg)
            if "pattern" in rule:
                check(re.fullmatch(rule["pattern"], item), msg)
        elif isinstance(item, dict):
            check(rule.get("minProperties", 0) <= len(item) <= rule.get("maxProperties", len(item)), msg)
            check(set(rule.get("required", [])) <= set(item), "missing fields in " + path)
            for key, child in item.items():
                if "propertyNames" in rule:
                    visit(rule["propertyNames"], key, path)
                sub = rule.get("properties", {}).get(key, rule.get("additionalProperties", True))
                check(sub is not False, "unknown field in " + path)
                if sub is not True:
                    visit(sub, child, path + "." + key)
        elif isinstance(item, list):
            check(rule.get("minItems", 0) <= len(item) <= rule.get("maxItems", len(item)), msg)
            for index, child in enumerate(item):
                if "items" in rule:
                    visit(rule["items"], child, f"{path}[{index}]")
                if rule.get("uniqueItems"):
                    check(child not in item[:index], "duplicate value in " + path)
        elif type(item) is int:
            check(rule.get("minimum", item) <= item <= rule.get("maximum", item), msg)
    visit(schema, value, "document")
