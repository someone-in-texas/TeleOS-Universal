# Standalone development previews

These unsigned previews let a developer test the packaged console on a clean desktop. Use a trusted checkout and keep the results private. The website and production installation path stay unchanged. On macOS, [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) remains the recommended edition.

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

The first command compares each file, rejects additional entries and checks the approved link destinations without launching the app. The second also runs the hidden console with a disposable home on a matching desktop. It waits for process exit before deleting the temporary home and rechecks the package afterward. It has a 90-second time limit. Confirm the actual native desktop and architecture independently as described in the [test matrix](targets.md). A translated process, static check or completed cross-build earns no native pass.

4. For an interactive check on that desktop, open the matching entry below. The uncompressed folder includes its runtime and game. It can start offline without a Node or Python installation. Linux still needs a compatible desktop, libraries and a working Chromium sandbox. If the OS blocks a preview, record the failure and leave system protections in place.

| Target | Archive | Entry in the extracted folder |
| --- | --- | --- |
| Windows x64 and ARM64 | ZIP | `TeleOS-Universal.exe` |
| Linux x64 and ARM64 | tar.gz | `./TeleOS-Universal` |
| Mac Intel and Apple Silicon, unofficial | tar.gz | `./TeleOS-Universal.command` |

The interactive preview uses a separate [per-user store](console.md#data-and-limits). Close it before testing another copy. A previous executable can remain in place. Preserve the data separately and check schema compatibility before switching builds. Removing a preview never requires deleting a library, changing a shortcut or stopping another application.

## What the checks establish

The [layout builder](../tools/preview_layout.py) verifies the upstream archive hash, native machine header, version and notices before reading the runtime. Windows and Linux follow the [manual Electron layout](https://www.electronjs.org/docs/latest/tutorial/application-distribution) under `resources/app`. The stock demo archive is omitted. Mac retains the original Electron bundle and uses a small shell launcher for the adjacent app. Only the expected internal framework aliases are allowed. Use the [distribution checklist](resources.md#check-the-distribution-notices) and `resources/NOTICES.txt` to locate the application license, notices for every selected resource and the runtime licenses.

The builder fixes entry order, timestamps and file modes. It reopens the finished archive and compares it to the working inventory before publishing a new content-addressed file. A conflicting destination stops the build. Compare repeat builds with the same Python and compression toolchain. Different compressors can produce different archive hashes for identical unpacked content.

The [startup check](../src/host/portable.cjs) reads a full payload digest, checks its target and verifies the application files before opening persistent state. It cannot authenticate itself or a replaced runtime. Keep the external check independent of the extracted app. The [checker](../tools/check_preview.py) expects a trusted build, a stable local folder and no concurrent writers.

## Release blockers

The separate [installation checks](installation.md) use disposable test identities. This workflow provides no installer, update channel, authenticated distribution manifest, signing service, notarization or automated rollback. The pinned Apple Silicon Electron development binary carries an ad hoc signature. Strict bundle verification reported a missing resource seal on both the original development runtime and its unmodified packaged copy. Treat that check as failed. Shipping requires a reviewed [signing and verification process](https://www.electronjs.org/docs/latest/tutorial/code-signing), native fresh-machine tests and recovery tests for every intended release target. Reassess Chromium runtime hardening, sandbox availability, codec rights and platform notices before any distribution.
