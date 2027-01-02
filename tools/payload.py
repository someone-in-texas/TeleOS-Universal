"""Assemble just the reviewed application directory and fixture data."""
import hashlib
import json
import os
import stat
from pathlib import Path
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from resources import MAC_REVISION, PROJECT, VENDOR, home_files, verify
from bridge import compile_preload
from notice_index import notice_index

# Changes to the application surface must be explicit. Never copy the checkout.
APP_FILES = (
    "src/saves/store.cjs", "src/saves/session.cjs", "src/saves/location.cjs",
    "src/saves/transfer.cjs", "src/saves/inventory.cjs",
    "src/saves/center.cjs",
    "src/checks/saves.cjs", "src/checks/compatibility.cjs",
    "vendor/contract/saves/v1/SaveLegacy.js",
    "vendor/contract/saves/v1/SaveCodec.js", "vendor/contract/saves/v1/SaveValidator.js",
    "vendor/contract/saves/v1/SavePlanner.js", "vendor/contract/saves/v1/SaveCatalog.js",
    "vendor/contract/saves/v1/SaveArchive.js", "vendor/contract/saves/v1/SaveGallery.js",
    "vendor/contract/saves/v1/SaveDesk.js", "vendor/contract/saves/v1/SaveService.js",
    "LICENSE", "NOTICE", "package.json", "package-lock.json", "targets.json",
    "src/main.cjs", "src/preload.cjs", "src/host/isolation.cjs", "src/host/services.cjs",
    "src/host/transfers.cjs", "src/host/file-dialogs.cjs", "src/host/portable.cjs", "src/host/channels.cjs",
    "src/host/channel-reader.cjs", "src/host/source-channels.cjs",
    "src/host/native-helper.cjs", "src/host/native-power.cjs", "src/host/bluetooth.cjs", "src/input/paired.cjs",
    "src/host/linux-desktop.cjs", "src/host/github-cli.cjs",
    "src/host/smoke.cjs", "src/probe/index.html", "src/probe/probe.css", "src/probe/probe.js",
    "src/checks/storage.cjs", "src/checks/cold-start.cjs",
    "src/checks/comet.cjs", "src/checks/comet-tour.cjs", "src/checks/comet-files.cjs",
    "src/checks/starter.cjs", "src/checks/api.cjs", "src/checks/scheduling.cjs",
    "src/checks/snapshot.cjs", "src/checks/video.cjs",
    "src/checks/pads.cjs", "src/checks/switch.cjs", "src/checks/documents.cjs", "src/checks/displays.cjs",
    "src/checks/reader.cjs", "src/checks/files.cjs", "src/checks/profile-preview.cjs",
    "src/checks/renderer.cjs", "src/checks/media.cjs", "src/checks/editing.cjs", "src/checks/rendering.cjs",
    "src/checks/timing.cjs", "src/checks/progress.cjs", "src/checks/accessibility.cjs",
    "src/checks/paired.cjs", "src/checks/menu-music.cjs", "src/checks/filters.cjs", "src/checks/album.cjs",
    "src/console/settings.cjs", "src/console/ui/settings.js", "src/console/ui/settings.css",
    "src/console/compatibility.cjs", "src/console/compatibility-report.cjs", "src/console/compatibility-panels.cjs",
    "src/console/trial.cjs", "src/console/trial/index.html", "src/console/trial/trail.js", "src/console/trial/sky.css",
    "vendor/contract/readiness/v1/compatibility.json",
    "src/console/menu.cjs", "src/console/panels.cjs", "src/console/controller-panels.cjs", "src/console/keys.cjs",
    "src/input/keyboard.cjs",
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
    "reference/gallery-v1.json", "reference/gallery-history-v1.json", "reference/comet-starter.json",
    "src/input/manifest.cjs", "src/packages/xml.cjs", "src/packages/listing.cjs", "src/packages/art.cjs",
    "src/packages/characters.cjs",
    "src/packages/cartridge.cjs", "src/packages/comet.cjs", "src/runtime/package.cjs", "src/checks/source-log.cjs", "src/checks/network.cjs",
    "src/packages/source-moves.cjs",
    "src/packages/catalog.cjs", "src/packages/shop.cjs", "src/packages/music.cjs", "src/packages/gallery.cjs",
    "src/runtime/shops.cjs", "src/runtime/shop-view.cjs", "src/runtime/gallery-store.cjs", "src/updates/gallery.cjs", "src/updates/listing.cjs",
    "src/updates/source-history.cjs", "src/updates/source-channel.cjs", "src/runtime/source-review.cjs",
    "src/updates/shop-media.cjs", "src/updates/shop-history.cjs", "src/updates/storefront.cjs",
    "src/packages/subscription.cjs", "src/runtime/shop-project.cjs", "src/runtime/local-shops.cjs",
    "src/runtime/public-shops.cjs",
    "src/console/discovery.cjs", "src/console/wishlist.cjs", "src/console/shop-pages.cjs", "src/console/shop-panels.cjs",
    "src/console/catalog-checks.cjs", "src/updates/catalog-schedule.cjs", "src/checks/catalog.cjs",
    "src/console/package-panels.cjs", "src/console/public-manager.cjs",
    "src/console/source-panels.cjs", "src/console/package-consent.cjs", "src/console/repository-manager.cjs",
    "src/checks/public-install.cjs", "src/checks/package-pad.cjs",
    "src/checks/shops.cjs", "src/checks/install.cjs", "src/runtime/library.cjs", "src/console/game-manager.cjs",
    "src/checks/local-games.cjs", "src/checks/statistics.cjs", "src/runtime/game-files.cjs", "src/packages/installed.cjs",
    "src/packages/project.cjs", "src/packages/tree.cjs", "src/runtime/local-games.cjs",
    "src/runtime/game-search.cjs", "src/runtime/game-grants.cjs", "src/console/game-access.cjs",
    "src/runtime/game-copies.cjs", "src/runtime/starter.cjs", "src/runtime/shop-copy.cjs",
    "src/packages/install.cjs", "src/console/shop-manager.cjs", "src/console/shop-trust.cjs",
    "src/console/shop-management.cjs", "src/console/developer-site.cjs",
    "src/console/personal-install.cjs", "src/checks/shop-management.cjs",
    "src/input/catalog.cjs", "src/packages/files.cjs", "src/console/profile-manager.cjs", "src/checks/profiles.cjs",
    "src/updates/announcement.cjs", "src/updates/console-notices.cjs",
    "src/host/notice-source.cjs", "src/console/teleos-updates.cjs",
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
    "src/checks/source-review.cjs",
    "src/checks/shared-project.cjs", "src/checks/owned-updates.cjs",
    "src/checks/gallery-membership.cjs", "src/checks/folder-shop.cjs", "src/checks/listing-identity.cjs",
    "src/packages/preview-log.cjs", "src/updates/preview.cjs", "src/console/preview-shelf.cjs", "src/checks/listing.cjs",
    "src/updates/check.cjs", "src/updates/history.cjs", "src/updates/releases.cjs", "src/updates/resolver.cjs",
    "src/console/desktop.cjs", "src/console/guide.cjs", "src/checks/console.cjs", "src/checks/settings.cjs", "src/checks/controllers.cjs",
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


def output_tree(payload):
    """Validate the paths once, before creating anything in the staging folder."""
    from contract.safety import check, safe
    expected = {}
    for path, data in payload.items():
        parts = path.split("/")
        if parts[0] in ("resources", "presentation", "orbit"):
            safe("/".join(parts[1:]))
        directory = expected
        for name in parts:
            check(name not in ("", ".", "..") and "\\" not in name and ":" not in name,
                  "invalid build path component")
        for name in parts[:-1]:
            directory = directory.setdefault(name, {})
            check(isinstance(directory, dict), "build file used as a directory")
        check(parts[-1] not in directory and isinstance(data, bytes), "conflicting build entry")
        directory[parts[-1]] = data
    return expected


def write_file(target, data):
    # Use the exclusive descriptor directly. A buffered stream may request
    # additional file information for each fresh file on Windows.
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
    fd = os.open(target, flags, 0o666)
    try:
        pending = memoryview(data)
        while pending:
            used = os.write(fd, pending)
            if not used:
                raise OSError("short build write")
            pending = pending[used:]
    finally:
        os.close(fd)


def write_tree(folder, entries):
    """Create every directory and file exclusively, including shared parents."""
    for name, item in entries.items():
        target = folder / name
        if isinstance(item, dict):
            target.mkdir()
            write_tree(target, item)
        else:
            write_file(target, item)


def verify_output(folder, expected):
    """Compare the exact names and bytes, including notices and the build index."""
    from contract.safety import check, link_or_reparse, regular_file

    def visit(directory, entries):
        before = directory.lstat()
        check(stat.S_ISDIR(before.st_mode) and not link_or_reparse(before)
              and directory.resolve() == directory, "unexpected link in build output")
        # Walk just the expected tree. Do not open unrelated or oversized
        # files, or descend into an unexpected directory or junction.
        remaining = set(entries)
        with os.scandir(directory) as children:
            for child in children:
                check(child.name in remaining, "unexpected build output entry")
                remaining.remove(child.name)
        check(not remaining, "missing build output entry")
        for name, item in entries.items():
            child = directory / name
            if isinstance(item, dict):
                visit(child, item)
            else:
                check(regular_file(child, limit=len(item)) == item, "build output differs")
        after = directory.lstat()
        check(not link_or_reparse(after) and os.path.samestat(before, after)
              and before.st_mtime_ns == after.st_mtime_ns, "build output changed during review")

    visit(folder, expected)


def orbit_files():
    from contract.safety import check, checked_files, read_json
    pin = read_json(PROJECT / "reference/mac/orbit.json")
    check(pin["revision"] == MAC_REVISION, "unreviewed resource revision")
    files = checked_files(PROJECT / ".local/inputs/orbit", pin["files"])
    check({"LICENSE", "NOTICE"}.issubset(files), "missing resource notices")
    return files, pin["files"]


def application():
    from contract.safety import regular_file
    files = {}
    for name in APP_FILES:
        source = PROJECT / name
        if source.resolve() != source:
            raise ValueError("invalid application file")
        files["app/" + name] = regular_file(source)
    for name in ("game", "reader"):
        files[f"app/src/runtime/{name}-preload.cjs"] = compile_preload(PROJECT, name)
    return files


def publish(base, dest, plan, payload):
    from contract.safety import check, real_directory
    real_directory(base)
    if any(dest == source or dest in source.parents or source in dest.parents for source in plan.sources):
        raise ValueError("output overlaps input")
    if dest.resolve() != dest or dest.is_symlink():
        raise ValueError("linked destination")
    selected = {"resources/" + name: data for name, data in plan.files.items()}
    selected["resources/manifest.json"] = plan.content
    check({k: v for k, v in payload.items() if k.startswith("resources/")} == selected,
          "resource selection differs from build payload")
    expected = output_tree(payload)
    if os.path.lexists(dest):
        try:
            verify_output(dest, expected)
        except (ValueError, OSError) as error:
            raise ValueError("existing output differs, preserved for review") from error
        return
    folder = Path(tempfile.mkdtemp(dir=base, prefix=".assembling-"))
    try:
        # The reviewed selection and its manifest are already in the
        # payload. Verify the complete build together before publication.
        real_directory(folder)
        write_tree(folder, expected)
        verify_output(folder, expected)
        if os.path.lexists(dest):
            raise ValueError("destination appeared during staging")
        folder.rename(dest)
    finally:
        if folder.exists():
            shutil.rmtree(folder)


def home_options(parser):
    appearance = parser.add_mutually_exclusive_group()
    appearance.add_argument("--theme", action="store_true", default=None, help="use the standard Mac Home media")
    appearance.add_argument("--plain", action="store_false", dest="theme", help="use the diagnostic background")


def build(target_id, label=None, theme=None, orbit=False, *, profile=None, roots=()):
    revision = verify()
    sys.path.insert(0, str(VENDOR))
    from cartridges import metadata, preview, selection
    from comet import with_starter
    from gallery import with_gallery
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
    # Always derive the address from reviewed inputs. An existing manifest
    # cannot select files, grant trust or replace source verification.
    payload = application()
    plan = selection(PROJECT, label) if profile is None else preview(PROJECT, profile, roots)
    if profile is None:
        plan = with_gallery(PROJECT, with_starter(PROJECT, plan))
    catalog = (json.dumps(metadata(plan), sort_keys=True, indent=2) + "\n").encode()
    if max(len(plan.content), len(catalog)) > 2 * 1024**2:
        raise ValueError("resource index exceeds the runtime limit")
    payload["app/catalog.json"] = catalog
    payload.update(("resources/" + name, data) for name, data in plan.files.items())
    payload["resources/manifest.json"] = plan.content
    extras = {}
    # Developer profiles opt in. Both standard game selections share the same offline Home.
    if theme is None:
        theme = profile is None
    for enabled, key, load in ((theme, "presentation", home_files), (orbit, "orbit", orbit_files)):
        if enabled:
            contents, extras[key] = load()
            payload.update((key + "/" + path, data) for path, data in contents.items())
    files = {name: digest(data) for name, data in payload.items()}
    payload["NOTICES.txt"] = notice_index(files, plan, APP_FILES, extras)
    files["NOTICES.txt"] = digest(payload["NOTICES.txt"])
    manifest = {"format": 1, "target": target, "electron": matrix["electron"],
                "contract": revision, "files": files}
    if profile is not None:
        manifest["profilePreview"] = digest(plan.content)
    data = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    if len(data) > 2 * 1024**2:
        raise ValueError("application index exceeds the runtime limit")
    payload["build.json"] = data
    dest = base / (target_id + "-" + digest(data)[:16])
    publish(base, dest, plan, payload)
    print(dest.relative_to(PROJECT).as_posix())
    return dest


if __name__ == "__main__":
    try:
        args = sys.argv[1:]
        flags = [flag for flag in args if flag.startswith("--")]
        args = [arg for arg in args if not arg.startswith("--")]
        profiles = [flag.partition("=")[2] for flag in flags if flag.startswith("--profile=")]
        roots = [flag.partition("=")[2] for flag in flags if flag.startswith("--root=")]
        options = [flag for flag in flags if not flag.startswith(("--profile=", "--root="))]
        if (len(args) not in (1, 2) or len(set(flags)) != len(flags) or len(profiles) > 1 or
                set(options) - {"--theme", "--plain", "--orbit"} or {"--plain", "--theme"} <= set(options)):
            raise ValueError("provide a target, an optional approved label or preview profile and build options")
        theme = True if "--theme" in flags else False if "--plain" in flags else None
        build(*args, theme=theme, orbit="--orbit" in flags,
              profile=profiles[0] if profiles else None, roots=roots)
    except (ValueError, OSError, IndexError) as error:
        sys.exit(str(error))
