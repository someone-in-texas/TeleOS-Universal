"""Build a sandbox-compatible single-file preload from reviewed host code."""
from hashlib import sha256

BRIDGE = "b45710bbca1be996ed27877e92417bf91fb98b3b1b852e4aba6ea725240c6769"


def compile_preload(project, name):
    raw = project / "reference/mac/Bridge.js"
    if name not in ("game", "reader"):
        raise ValueError("unknown preload")
    loader = project / f"src/runtime/{name}-preload.cjs"
    observer = project / "src/runtime/editing.js"
    offline = project / "src/runtime/offline.js"
    if any(f.resolve() != f or not f.is_file() or f.stat().st_nlink != 1 for f in (raw, loader, observer, offline)):
        raise ValueError("expected direct host sources")
    template = loader.read_text(encoding="utf-8")
    for marker, file in (("/* INSERT EDITING OBSERVER */", observer), ("/* INSERT OFFLINE POLICY */", offline)):
        if template.count(marker) != 1:
            raise ValueError("invalid preload template")
        template = template.replace(marker, file.read_text(encoding="utf-8"))
    if name == "reader":
        return template.encode("utf-8")
    data = raw.read_bytes()
    if sha256(data).hexdigest() != BRIDGE:
        raise ValueError("Mac bridge differs from reviewed revision")
    source = data.decode("utf-8")
    changes = {
        "  const api = Object.freeze({": """  // A game may call list() in its first inline script. Hold the first
  // request until the active host permits play, just as on Mac.
  let beginSaves
  const firstPlay = options.saves && new Promise(resolve => {
    beginSaves = () => { beginSaves = null; resolve() }
  })
  const saveAPI = options.saves ? saveBridge(options, async text => {
    if (beginSaves) await firstPlay
    if (suspended || closing) return '{"error":"BUSY"}'
    return progress(text)
  }, () => closing || (suspended && !beginSaves)) : null
  const api = Object.freeze({
    ...(saveAPI ? { saves: saveAPI.api } : {}),""",
        "    suspend, resume, displayMode,": """    suspend, resume, displayMode,
    ...(saveAPI ? { saveCheckpoint: saveAPI.checkpoint, beginSaves: () => beginSaves?.() } : {}),""",
        "window.webkit.messageHandlers.consoleHost.postMessage(message)": "post(message)",
        "window.webkit.messageHandlers.gamepadRumble.postMessage(JSON.stringify({ index, id, effect }))":
            "playRumble(JSON.stringify({ index, id, effect }))",
        "__TELEOS_OPTIONS__": "config",
    }
    for old, new in changes.items():
        if source.count(old) != 1:
            raise ValueError("unexpected bridge template")
        source = source.replace(old, new)
    marker = "/* INSERT PINNED GAME API */"
    if template.count(marker) != 1:
        raise ValueError("invalid game preload template")
    extension = project / "vendor/contract/saves/v1/SaveBridge.js"
    if extension.resolve() != extension or not extension.is_file() or extension.stat().st_nlink != 1:
        raise ValueError("expected reviewed save bridge")
    return template.replace(marker, extension.read_text(encoding="utf-8") + "\n;\n" + source).encode("utf-8")
