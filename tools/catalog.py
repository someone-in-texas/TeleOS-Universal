"""Read reviewed controller definitions and shop identities without resolving repositories."""
from contract import manifests
from contract.safety import sha


def profile(raw):
    xml = manifests.parse(raw, "controller")
    result = {key: xml.get(key) for key in ("id", "name", "version", "driver", "layout")}
    result["manifest"] = sha(raw)
    result["matches"] = [match.attrib for match in xml.findall("match")]
    for key in ("buttons", "axes"):
        mapping = xml.find(key)
        result[key] = mapping.attrib if mapping is not None else {}
    device = xml.find("device")
    if device is not None:
        result["device"] = {key: manifests.parse_number(value, key) if key in ("vendorID", "productID") else value
                            for key, value in device.attrib.items()}
    report = xml.find("report")
    if report is not None:
        fields = []
        for item in report:
            field = {"kind": item.tag}
            for key, value in item.attrib.items():
                if key in ("name", "format"):
                    field[key] = value
                elif key == "invert":
                    field[key] = value == "true"
                else:
                    field[key] = manifests.parse_number(value, key)
            fields.append(field)
        result["report"] = {"id": manifests.parse_number(report.get("id"), "id"),
                            "bytes": manifests.parse_number(report.get("bytes"), "bytes"),
                            "fields": fields}
    return result


def shop(raw):
    """Record identity. The console reads every listing from these same checked bytes."""
    xml = manifests.parse(raw, "shop")
    return {"id": xml.findtext("id", "").strip(), "version": xml.findtext("version", "").strip(),
            "manifest": sha(raw)}
