# Standalone development previews

Use a trusted checkout and keep these developer previews private. The six portable archives are unsigned. A separate [local Mac app](#local-mac-app) supports a strict signature check on development builds. The website and production installation path stay unchanged. On macOS, [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) remains the recommended edition.

## Build

Use Python 3.9+ with zlib. On Windows replace `python3` with `py -3`. First check the [runtime matrix](targets.md) and the target's native requirements. To create an ARM64 Linux preview with the offline Signal Bench cartridge, run one of these commands.

```sh
python3 -I tools/portable.py linux-arm64 --download
python3 -I tools/portable.py linux-arm64 --directory PATH_TO_ELECTRON_ZIPS
```

The first explicitly downloads the pinned Electron release into memory. The second is offline and takes the original ZIP names from `npm run targets`. Substitute any of the six target IDs or `all`. The [builder](../tools/portable.py) needs no system installation, npm modules or cross-compiler. The output volume must support hard links.

After [preparing the public inputs](resources.md), you can append `--bundle official --theme` to either command for a private compatibility test. Verify the media notices and obtain any needed rights before distribution. The packaging path omits Orbit Arcade, the optional controller service, personal projects, settings, captures and links to a local repository or library. The archive carries the [agent agreement](../player/AGENTS.md.in) and an exact zero followed by a newline in `Settings/Contributor.conf`. The builder and external checker reject additional settings and local overrides. Older unsigned archives without this default need a fresh build. No contributor access is enabled. Controller hardware checks use the [checkout launcher](controllers.md).

## Inspect and run

The builder prints the archive path under `dist/`, its SHA-256 and a separate **Inventory SHA-256**. Keep both full hashes from the original trusted build. The output filename has only a short prefix. Neither a digest found beside a download nor the inventory inside an archive proves who supplied it.

1. Compare the complete archive SHA-256 before extraction. Use `Get-FileHash -Algorithm SHA256 -LiteralPath 'ARCHIVE'` in PowerShell, `sha256sum ARCHIVE` on Linux or `shasum -a 256 ARCHIVE` on Mac.
2. Extract the matching ZIP or tarball into a **new empty folder**. Use a short path on Windows. On Linux and Mac preserve Unix modes and the Mac framework links with `tar -xzf ARCHIVE -C EMPTY_FOLDER`. Never unpack over another copy. Leave the folder contents intact.
3. In the trusted source checkout, check the extracted top-level folder. Substitute the actual folder and the full inventory digest recorded at build time.

```sh
python3 -I tools/check_preview.py EXTRACTED_FOLDER INVENTORY_SHA256
python3 -I tools/check_preview.py EXTRACTED_FOLDER INVENTORY_SHA256 --smoke
```

The first command compares each file, rejects additional entries and checks the approved link destinations without launching the app. The second also runs the hidden console with a disposable home on a matching desktop. It waits for process exit before deleting the temporary home and rechecks the package afterward. The console has a 90-second time limit. Current previews also get a 30-second check that the badge command refuses a permanent change in the test environment and removes its temporary profile. Confirm the actual native desktop and architecture independently as described in the [test matrix](targets.md). A translated process, static check or completed cross-build earns no native pass.

4. For an interactive check on that desktop, open the matching entry below. The uncompressed folder includes its runtime and game. It can start offline without a Node or Python installation. Linux still needs a compatible desktop, libraries and a working Chromium sandbox. If the OS blocks a preview, record the failure and leave system protections in place.

| Target | Archive | Entry in the extracted folder |
| --- | --- | --- |
| Windows x64 and ARM64 | ZIP | `TeleOS-Universal.exe` |
| Linux x64 and ARM64 | tar.gz | `./TeleOS-Universal` |
| Mac Intel and Apple Silicon, unofficial | tar.gz | `./TeleOS-Universal.command` |

The interactive preview uses a separate [per-user store](console.md#data-and-limits). Close it before testing another copy. A previous executable can remain in place. Preserve the data separately and check schema compatibility before switching builds. Removing a preview never requires deleting a library, changing a shortcut or stopping another application.

## After a playtest

If you tested a game for the player in this preview, select **Mark as Unread** in Game Details to restore the blue dot. You can also run the appropriate command from the extracted folder. Use the cartridge ID from `cartridge.xml`. The example uses Signal Bench.

| Desktop | Command |
| --- | --- |
| Linux | `./TeleOS-Universal --mark-unread example.bench` |
| Windows PowerShell | `.\TeleOS-Universal.exe --mark-unread example.bench` |
| Mac archive | `./TeleOS-Universal.command --mark-unread example.bench` |
| Locally signed app on Mac | `"./TeleOS Universal Preview.app/Contents/MacOS/TeleOS Universal Preview" --mark-unread example.bench` |

Run a preview normally at least once before using this command. It uses only the preview’s library on this account. A running console handles the request itself. The command exits without opening a game or a window. It returns 0 for a confirmed mark, 64 for an unknown ID or incorrect arguments and 74 if the write cannot be confirmed. Windows may show no terminal output. Check the dot on Home. A [checkout playtest](authoring.md#after-a-playtest) uses a separate library and command.

## What the checks establish

The [layout builder](../tools/preview_layout.py) verifies the upstream archive hash, native machine header, version and notices before reading the runtime. Windows and Linux follow the [manual Electron layout](https://www.electronjs.org/docs/latest/tutorial/application-distribution) under `resources/app`. The stock demo archive is omitted. Mac retains the original Electron bundle and uses a small shell launcher for the adjacent app. Only the expected internal framework aliases are allowed. Use the [distribution checklist](resources.md#check-the-distribution-notices) and `resources/NOTICES.txt` to locate the application license, notices for every selected resource and the runtime licenses.

The builder fixes entry order, timestamps and file modes. It reopens the finished archive and compares it to the working inventory before publishing a new content-addressed file. A conflicting destination stops the build. Compare repeat builds with the same Python and compression toolchain. Different compressors can produce different archive hashes for identical unpacked content.

The [startup check](../src/host/portable.cjs) reads a full payload digest, checks its target and verifies the application files before opening persistent state. It cannot authenticate itself or a replaced runtime. Keep the external check independent of the extracted app. The [checker](../tools/check_preview.py) expects a trusted build, a stable local folder and no concurrent writers.

## Local Mac app

For voluntary Universal development on a Mac, supply the original ZIP from the [runtime matrix](targets.md) and use Apple’s installed `codesign` tool. This [builder](../tools/mac_preview.py) works offline and signs only its own fresh output. On Apple Silicon run the following from the Universal checkout.

```sh
python3 -I tools/mac_preview.py macos-arm64 --directory PATH_TO_ELECTRON_ZIPS --smoke
```

Use `macos-x64` on Intel. Omit `--smoke` to build and verify the other Mac architecture without executing it. The default uses Signal Bench. Append `--bundle official --theme` for the private official selection after [preparing the public inputs](resources.md). Each build prints a new location under `dist/` and a digest of the app inventory. There is no automatic installation or replacement.

The [layout](../tools/mac_layout.py) follows Electron’s [manual packaging instructions](https://www.electronjs.org/docs/latest/tutorial/application-distribution). The reviewed app goes into `Contents/Resources/app`. The stock demo stays out. The host and four helpers have distinct Universal names and bundle IDs. All 14 executable headers must match the CPU. The app verifies the payload, runtime notices, player agreement, disabled contributor default and empty locale directories before opening storage.

The builder signs nested code first and verifies each component, then checks the app with `codesign --verify --strict --deep --all-architectures`. See Apple’s [code signing guidance](https://developer.apple.com/library/archive/technotes/tn2206/_index.html). The smoke test launches only on the matching desktop and repeats the checks after exit. It uses a temporary home. An interactive launch uses the same independent Universal preview store as the portable launcher.

An ad hoc signature lets this check detect changes to sealed resources. It supplies no publisher identity, distribution certificate or notarization. Keep system protections enabled. The separate [installer experiment](installation.md) accepts the portable archive format only.

## Release blockers

The separate [installation checks](installation.md) use disposable test identities. This workflow provides no installer, update channel, authenticated distribution manifest, signing service, notarization or automated rollback. The pinned Apple Silicon Electron development binary carries an ad hoc signature. Strict bundle verification reported a missing resource seal on both the original development runtime and its unmodified packaged copy. Treat that check as failed. Shipping requires a reviewed [signing and verification process](https://www.electronjs.org/docs/latest/tutorial/code-signing), native fresh-machine tests and recovery tests for every intended release target. Reassess Chromium runtime hardening, sandbox availability, codec rights and platform notices before any distribution.
