"""Read reviewed controller definitions and shop previews without resolving repositories."""
from contract import manifests
from contract.safety import check, safe, sha


def number(value):
    return int(value, 16 if value.startswith("0x") else 10)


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
        result["device"] = {key: number(value) if key in ("vendorID", "productID") else value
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
                    field[key] = number(value)
            fields.append(field)
        result["report"] = {"id": number(report.get("id")), "bytes": number(report.get("bytes")),
                            "fields": fields}
    return result


def shop(raw, files):
    xml = manifests.parse(raw, "shop")
    result = {key: xml.findtext(key, "").strip() for key in ("id", "name", "publisher", "description", "version")}
    result.update({"manifest": sha(raw), "items": {}, "shelves": [], "art": {}})

    def asset(name):
        if not name:
            return None
        path = safe(name)
        check(path in files, "missing offline shop preview")
        return path

    theme = xml.find("theme")
    if theme is not None:
        result["art"] = {key: asset(theme.findtext(key)) for key in ("logo", "background", "music")}
    for collection in xml.findall("collection"):
        shelf = {"name": collection.get("name"), "ids": []}
        for listing in collection:
            key = listing.get("id")
            shelf["ids"].append(key)
            item = result["items"].setdefault(key, {"kind": listing.tag, "id": key})
            for tag in ("label", "genre", "description"):
                if listing.findtext(tag):
                    item[tag] = listing.findtext(tag).strip()
            cover = listing.find("cover")
            if cover is not None:
                item["cover"] = asset(cover.get("src"))
            screenshots = listing.find("screenshots")
            if screenshots is not None and screenshots.get("source") == "shop":
                item["screenshots"] = [{"src": asset(shot.get("src")), "caption": shot.get("caption")}
                                       for shot in screenshots.findall("screenshot")]
        result["shelves"].append(shelf)
    return result
