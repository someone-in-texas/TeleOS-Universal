"""Assemble just the reviewed application directory and fixture data."""
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from resources import PROJECT, VENDOR, verify
from bridge import compile_preload
from notice_index import notice_index

# Changes to the application surface must be explicit. Never copy the checkout.
APP_FILES = (
    "LICENSE", "NOTICE", "package.json", "package-lock.json", "targets.json",
    "src/main.cjs", "src/preload.cjs", "src/host/isolation.cjs", "src/host/services.cjs",
    "src/host/transfers.cjs", "src/host/file-dialogs.cjs", "src/host/portable.cjs", "src/host/channels.cjs",
    "src/host/native-helper.cjs", "src/host/native-power.cjs", "src/host/bluetooth.cjs", "src/input/paired.cjs",
    "src/host/linux-desktop.cjs", "src/host/github-cli.cjs",
    "src/host/smoke.cjs", "src/probe/index.html", "src/probe/probe.css", "src/probe/probe.js",
    "src/checks/storage.cjs", "src/checks/comet.cjs", "src/checks/comet-tour.cjs", "src/checks/comet-files.cjs",
    "src/checks/starter.cjs", "src/checks/api.cjs", "src/checks/scheduling.cjs",
    "src/checks/snapshot.cjs", "src/checks/video.cjs",
    "src/checks/pads.cjs", "src/checks/switch.cjs", "src/checks/documents.cjs", "src/checks/displays.cjs",
    "src/checks/reader.cjs", "src/checks/files.cjs", "src/checks/profile-preview.cjs",
    "src/checks/renderer.cjs", "src/checks/media.cjs", "src/checks/editing.cjs", "src/checks/rendering.cjs",
    "src/checks/timing.cjs", "src/checks/accessibility.cjs",
    "src/checks/paired.cjs",
    "src/console/menu.cjs", "src/console/panels.cjs", "src/console/controller-panels.cjs", "src/console/keys.cjs",
    "src/console/controllers.cjs", "src/console/feedback.cjs", "src/console/wireless.cjs",
    "src/input/gate.cjs", "src/input/hub.cjs", "src/input/seats.cjs", "src/input/consent.cjs",
    "src/console/power.cjs", "src/host/power.cjs", "src/input/shutdown.cjs", "src/console/shortcuts.cjs",
    "src/console/toolbar.cjs", "src/console/toolbar-preload.cjs", "src/console/window.cjs", "src/console/displays.cjs",
    "src/console/ui/toolbar.html", "src/console/ui/toolbar.css",
    "src/console/commands.cjs", "src/console/menus.cjs",
    "src/input/protocol.cjs", "src/input/service.cjs", "src/input/sources.cjs", "src/input/reports.cjs",
    "src/input/usb.cjs", "src/input/report-service.cjs",
    "src/input/switch.cjs", "src/input/switch-output.cjs", "src/input/switch-link.cjs",
    "tools/pads.cjs", "reference/sdl.json",
    "src/input/profiles.cjs", "src/packages/identity.cjs", "reference/mac/orbit.json", "reference/mac/gallery.json",
    "src/input/manifest.cjs", "src/packages/xml.cjs", "src/packages/listing.cjs", "src/packages/art.cjs",
    "src/packages/characters.cjs",
    "src/packages/cartridge.cjs", "src/runtime/package.cjs", "src/checks/source-log.cjs", "src/checks/network.cjs",
    "src/packages/catalog.cjs", "src/packages/shop.cjs", "src/packages/music.cjs", "src/packages/gallery.cjs",
    "src/runtime/shops.cjs", "src/runtime/gallery-store.cjs", "src/updates/gallery.cjs", "src/updates/listing.cjs",
    "src/updates/shop-media.cjs", "src/updates/shop-history.cjs", "src/updates/storefront.cjs",
    "src/packages/subscription.cjs", "src/runtime/shop-project.cjs", "src/runtime/local-shops.cjs",
    "src/runtime/public-shops.cjs",
    "src/console/discovery.cjs", "src/console/wishlist.cjs", "src/console/shop-pages.cjs", "src/console/shop-panels.cjs",
    "src/console/catalog-checks.cjs", "src/updates/catalog-schedule.cjs", "src/checks/catalog.cjs",
    "src/console/package-panels.cjs", "src/console/public-manager.cjs",
    "src/console/package-consent.cjs", "src/console/repository-manager.cjs",
    "src/checks/public-install.cjs", "src/checks/package-pad.cjs",
    "src/checks/shops.cjs", "src/checks/install.cjs", "src/runtime/library.cjs", "src/console/game-manager.cjs",
    "src/checks/local-games.cjs", "src/checks/statistics.cjs", "src/runtime/game-files.cjs", "src/packages/installed.cjs",
    "src/packages/project.cjs", "src/packages/tree.cjs", "src/runtime/local-games.cjs",
    "src/runtime/game-search.cjs", "src/runtime/game-grants.cjs", "src/console/game-access.cjs",
    "src/runtime/game-copies.cjs", "src/runtime/shop-copy.cjs",
    "src/packages/install.cjs", "src/console/shop-manager.cjs", "src/console/shop-trust.cjs",
    "src/console/shop-management.cjs", "src/console/developer-site.cjs",
    "src/console/personal-install.cjs", "src/checks/shop-management.cjs",
    "src/input/catalog.cjs", "src/packages/files.cjs", "src/console/profile-manager.cjs", "src/checks/profiles.cjs",
    "src/console/update-panels.cjs", "src/console/update-manager.cjs", "src/updates/manifest.cjs", "src/checks/updates.cjs",
    "src/updates/github.cjs", "src/updates/git-tree.cjs", "src/updates/repository.cjs",
    "src/updates/inventory.cjs", "src/updates/software.cjs",
    "src/updates/preferences.cjs", "src/runtime/catalog-cache.cjs", "src/runtime/preview-store.cjs",
    "src/updates/approvals.cjs", "src/updates/public-package.cjs", "src/checks/public-source.cjs",
    "src/runtime/shop-permissions.cjs", "src/runtime/gallery-membership.cjs",
    "src/updates/receipts.cjs", "src/runtime/public-install.cjs", "src/runtime/shared-project.cjs",
    "src/runtime/verified-copy.cjs", "src/runtime/replace-export.cjs", "src/runtime/recovery.cjs",
    "src/updates/exchange-journal.cjs", "src/runtime/restore-export.cjs",
    "src/runtime/new-copy.cjs", "src/runtime/resume-install.cjs",
    "src/checks/package-update.cjs", "src/checks/repository.cjs", "src/checks/public-shop.cjs",
    "src/checks/shared-project.cjs", "src/checks/owned-updates.cjs",
    "src/checks/gallery-membership.cjs", "src/checks/folder-shop.cjs", "src/checks/listing-identity.cjs",
    "src/packages/preview-log.cjs", "src/updates/preview.cjs", "src/console/preview-shelf.cjs", "src/checks/listing.cjs",
    "src/updates/check.cjs", "src/updates/history.cjs", "src/updates/releases.cjs", "src/updates/resolver.cjs",
    "src/console/desktop.cjs", "src/console/guide.cjs", "src/checks/console.cjs", "src/checks/controllers.cjs",
    "src/console/protocol.cjs", "src/console/preload.cjs", "src/console/ui/index.html",
    "src/console/ui/home.js", "src/console/ui/panels.js", "src/console/ui/sound.js", "src/console/ui/pointer.js",
    "src/console/ui/home.css", "src/console/ui/panels.css", "src/console/ui/contrast.css",
    "src/console/ui/shops.js", "src/console/ui/shops.css",
    "src/console/ui/gallery.css", "src/console/ui/gallery.js",
    "src/console/ui/controllers.css", "src/console/ui/controllers.js",
    "src/console/notice.cjs", "src/console/notice-preload.cjs", "src/console/ui/notice.html", "src/console/ui/notice.css",
    "src/photos/format.cjs", "src/photos/png.cjs", "src/photos/pixels.cjs", "src/photos/filters.cjs",
    "src/photos/bloom.cjs", "src/photos/instant.cjs", "src/photos/worker.cjs", "src/photos/store.cjs",
    "src/photos/capture.cjs", "src/photos/gallery.cjs",
    "src/console/history.cjs", "src/console/storage.cjs", "src/console/unread.cjs",
    "src/console/mark-command.cjs", "src/input/frames.cjs", "src/input/motor.cjs",
    "src/runtime/log-overlay.cjs", "src/runtime/choosers.cjs", "src/runtime/downloads.cjs",
    "src/runtime/view.cjs", "src/runtime/reader.cjs", "src/runtime/network.cjs",
    "src/runtime/desktop.cjs", "src/runtime/session.cjs", "src/runtime/verify.cjs",
    "tools/targets.cjs", "src/runtime/assets.cjs", "src/runtime/cartridge.cjs",
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def contents(folder):
    files = {}
    for file in folder.rglob("*"):
        if file.is_symlink() or file.resolve() != file:
            raise ValueError("unexpected link in build output")
        if file.is_dir():
            continue
        if not file.is_file() or file.stat().st_nlink != 1:
            raise ValueError("unexpected file in build output")
        files[file.relative_to(folder).as_posix()] = digest(file.read_bytes())
    return files


def stage_extra(name, destination):
    from contract.safety import check, checked_files, read_json
    check(name in ("home", "orbit"), "unknown optional selection")
    pin = read_json(PROJECT / "reference/mac" / (name + ".json"))
    check(pin["revision"] == "fc3e814f16f52e65c06a2c87944fab8f150630aa", "unreviewed resource revision")
    files = checked_files(PROJECT / ".local/inputs" / name, pin["files"])
    check({"LICENSE", "NOTICE"}.issubset(files), "missing resource notices")
    for relative, data in files.items():
        dest = destination / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as stream:
            stream.write(data)
    return pin["files"]


def build(target_id, label=None, theme=False, orbit=False, *, profile=None, roots=()):
    revision = verify()
    sys.path.insert(0, str(VENDOR))
    from contract import bundle
    from cartridges import metadata, preview, selection
    if (profile is not None and (label is not None or orbit)) or (roots and profile is None):
        raise ValueError("use --root with --profile and omit the bundle label and --orbit")
    matrix = json.loads((PROJECT / "targets.json").read_text(encoding="utf-8"))
    target = next((t for t in matrix["targets"] if t["id"] == target_id), None)
    if not target or target_id not in {os + "-" + cpu for os in ("windows", "linux", "macos")
                                       for cpu in ("x64", "arm64")}:
        raise ValueError("unknown target")
    base = PROJECT / "out"
    if base.resolve() != base or (base / ".git").exists() or (base / ".git").is_symlink():
        raise ValueError("output must stay in project")
    base.mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=base, prefix=".assembling-"))
    try:
        for name in APP_FILES:
            source, dest = PROJECT / name, folder / "app" / name
            if source.resolve() != source or not source.is_file():
                raise ValueError("invalid application file")
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(source.read_bytes())
        for name in ("game", "reader"):
            (folder / f"app/src/runtime/{name}-preload.cjs").write_bytes(compile_preload(PROJECT, name))
        plan = selection(PROJECT, label) if profile is None else preview(PROJECT, profile, roots)
        catalog = metadata(plan)
        contents_json = (json.dumps(catalog, sort_keys=True, indent=2) + "\n").encode()
        if max(len(plan.content), len(contents_json)) > 2 * 1024**2:
            raise ValueError("resource index exceeds the runtime limit")
        (folder / "app/catalog.json").write_bytes(contents_json)
        bundle.stage(plan, folder / "resources")
        extras = {}
        if theme:
            extras["presentation"] = stage_extra("home", folder / "presentation")
        if orbit:
            extras["orbit"] = stage_extra("orbit", folder / "orbit")
        files = contents(folder)
        index = notice_index(files, plan, APP_FILES, extras)
        with (folder / "NOTICES.txt").open("xb") as stream:
            stream.write(index)
        files["NOTICES.txt"] = digest(index)
        manifest = {"format": 1, "target": target, "electron": matrix["electron"],
                    "contract": revision, "files": files}
        if profile is not None:
            manifest["profilePreview"] = digest(plan.content)
        data = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
        if len(data) > 2 * 1024**2:
            raise ValueError("application index exceeds the runtime limit")
        (folder / "build.json").write_bytes(data)
        dest = base / (target_id + "-" + digest(data)[:16])
        if dest.resolve() != dest:
            raise ValueError("linked destination")
        if dest.exists():
            if not dest.is_dir() or contents(dest) != contents(folder):
                raise ValueError("existing output differs, preserved for review")
        else:
            folder.rename(dest)
        print(dest.relative_to(PROJECT).as_posix())
        return dest
    finally:
        if folder.exists():
            shutil.rmtree(folder)


if __name__ == "__main__":
    try:
        args = sys.argv[1:]
        flags = [flag for flag in args if flag.startswith("--")]
        args = [arg for arg in args if not arg.startswith("--")]
        profiles = [flag.partition("=")[2] for flag in flags if flag.startswith("--profile=")]
        roots = [flag.partition("=")[2] for flag in flags if flag.startswith("--root=")]
        options = [flag for flag in flags if not flag.startswith(("--profile=", "--root="))]
        if (len(args) not in (1, 2) or len(set(flags)) != len(flags) or len(profiles) > 1 or
                set(options) - {"--theme", "--orbit"}):
            raise ValueError("provide a target, an optional approved label or preview profile and build options")
        build(*args, theme="--theme" in flags, orbit="--orbit" in flags,
              profile=profiles[0] if profiles else None, roots=roots)
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
