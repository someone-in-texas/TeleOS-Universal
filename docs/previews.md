# Standalone development previews

Use a trusted checkout and keep these developer previews private. The six portable archives are unsigned. A separate [local Mac app](#local-mac-app) supports a strict signature check on development builds. The website and production installation path stay unchanged. On macOS, [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) remains the recommended edition.

## Build

Use Python 3.9+ with zlib. On Windows replace `python3` with `py -3`. First check the [runtime matrix](targets.md) and the target's native requirements. To create an ARM64 Linux preview with Comet Run, run one of these commands.

```sh
python3 -I tools/portable.py linux-arm64 --download
python3 -I tools/portable.py linux-arm64 --directory PATH_TO_ELECTRON_ZIPS
```

The first explicitly downloads the pinned Electron release into memory. The second is offline and takes the original ZIP names from `npm run targets`. Substitute any of the six target IDs or `all`. The [builder](../tools/portable.py) needs no system installation, npm modules or cross-compiler. On a matching Windows or Linux computer it tries to include the native [channel helper](#include-managed-installs-or-a-battery-reader). A cross build needs a matching helper ID for package checks. The output volume must support hard links.

For the [optional Signal Bench test](agent-console-development.md), append `--bundle bench` to either command. Verify the media notices and obtain any needed rights before distribution. Both selections include the [standard Home media](resources.md#home-artwork-and-audio). Use `--plain` for a diagnostic package. The default package omits the controller service. All packages omit Orbit Arcade, personal projects, settings, captures and links to a local repository or library. The archive carries the [agent agreement](../player/AGENTS.md.in) and an exact zero followed by a newline in `Settings/Contributor.conf`. The builder and external checker reject additional settings and local overrides. Older unsigned archives without this default need a fresh build. No contributor access is enabled. Use the [checkout launcher](controllers.md) or [include a controller build](#include-a-controller-build) to test gamepads.

Each new preview includes the [optional game testing guide](agent-game-testing.md) as `GAME-TESTING.md` next to `AGENTS.md`. In the local Mac app they are in `Contents/Resources`. Ask for the quick pass when working on a small change.

## Inspect and run

The builder prints the archive path under `dist/`, its SHA-256 and a separate **Inventory SHA-256**. Keep both full hashes from the original trusted build. The output filename has only a short prefix. Neither a digest found beside a download nor the inventory inside an archive proves who supplied it.

1. Compare the complete archive SHA-256 before extraction. Use `Get-FileHash -Algorithm SHA256 -LiteralPath 'ARCHIVE'` in PowerShell, `sha256sum ARCHIVE` on Linux or `shasum -a 256 ARCHIVE` on Mac.
2. Extract the matching ZIP or tarball into a **new empty folder**. Use a short path on Windows. On Linux and Mac preserve Unix modes and the Mac framework links with `tar -xzf ARCHIVE -C EMPTY_FOLDER`. Never unpack over another copy. Leave the folder contents intact.
3. In the trusted source checkout, check the extracted top-level folder. Substitute the actual folder and the full inventory digest recorded at build time.

```sh
python3 -I tools/check_preview.py EXTRACTED_FOLDER INVENTORY_SHA256
python3 -I tools/check_preview.py EXTRACTED_FOLDER INVENTORY_SHA256 --smoke
```

The first command compares each file, rejects additional entries and checks the approved link destinations without launching the app. The second also runs the hidden console with a disposable home on a matching desktop. It waits for process exit before deleting the temporary home and rechecks the package afterward. The console has a 90-second time limit. If it times out or exits with an error, the verifier reports the last recognized check and its start time when available. A reported start does not establish that the check finished. Current previews also get a 30-second check that the badge command refuses a permanent change in the test environment and removes its temporary profile. Confirm the actual native desktop and architecture independently as described in the [test matrix](targets.md). A translated process, static check or completed cross-build earns no native pass.

4. For an interactive check on that desktop, open the matching entry below. The uncompressed folder includes its runtime and game. It can start offline without a Node or Python installation. Linux still needs a compatible desktop, libraries and a working Chromium sandbox. If the OS blocks a preview, record the failure and leave system protections in place.

| Target | Archive | Entry in the extracted folder |
| --- | --- | --- |
| Windows x64 and ARM64 | ZIP | `TeleOS-Universal.exe` |
| Linux x64 and ARM64 | tar.gz | `./TeleOS-Universal` |
| Mac Intel and Apple Silicon, unofficial | tar.gz | `./TeleOS-Universal.command` |

The interactive preview uses a separate [per-user store](console.md#data-and-limits). Close it before testing another copy. A previous executable can remain in place. Preserve the data separately and check schema compatibility before switching builds. Removing a preview never requires deleting a library, changing a shortcut or stopping another application.

## Include a controller build

This option is for core developers. Keyboard controls need no controller helper. To test a standalone package, first build one [virtual controller helper](controllers.md#native-development-test) on the target computer. Keep the full 64-character ID from the build. Use a trusted checkout and your own output. A digest identifies a file and cannot tell you who built it.

For example, on Linux ARM64 with the reviewed runtime archive available locally, replace the two placeholders and run the following command.

```sh
python3 -I tools/portable.py linux-arm64 --directory PATH_TO_ELECTRON_ZIPS --virtual-pads BUILD_ID
```

Use one matching target and one ID. [Verify the extracted package and run the smoke check](#inspect-and-run). It starts the virtual helper in a disposable home and checks controller and USB reports. With the official selection, check for both simulated Switch readers. Virtual builds never request hardware. Starting the same package normally leaves the helper off.

To test physical gamepads separately, use a [device build](controllers.md#device-build-and-limits) and `--device-pads BUILD_ID` in place of the virtual option. Neither packaging nor the smoke check starts a device helper. The ordinary launch also leaves it off. After verifying the package and getting the player's permission for controller input and rumble, use the matching command inside the extracted folder.

| System | Start with gamepads |
| --- | --- |
| Windows PowerShell | `.\TeleOS-Universal.exe --gamepads` |
| Linux | `./TeleOS-Universal --gamepads` |
| Mac development archive | `./TeleOS-Universal.command --gamepads` |

For a [local Mac app](#local-mac-app), use the same build options with `tools/mac_preview.py`. Launch the verified app's `Contents/MacOS/TeleOS Universal Preview` executable with `--gamepads` only for a device build. TeleOS for Mac remains the recommended Mac edition.

Quit and restart normally to return to keyboard-only play. Keep OS permissions unchanged. If the program cannot start the helper, use the keyboard and check the target and package. Separate Bluetooth management and experimental direct input readers still use a development checkout.

The [packager](../tools/preview_pads.py) checks the mode, target, executable header, SDL license and current helper sources. The selected bytes and notice are indexed under `resources/host/pads/` or the Mac app's `Contents/Resources/host/pads/`. The application verifies them before opening its library and stages only the selected executable in its temporary directory. It accepts no helper path. Treat each package as a private, independent test build. Check native dependencies, signing, licenses and device behavior on every target before distribution.

## Include managed installs or a battery reader

For Windows and Linux, the builder tries to build and include the [native channel helper](updates.md#shop-markers) for a matching host and target. When no compiler is available or the target differs, the builder warns that the archive omits package checks and managed installs. Use `--no-channel-helper` for an intentionally minimal diagnostic build. Existing previews without a helper need a fresh package for those functions.

To select a specific build, use `--channel-helper CHANNEL_ID` with a single matching target. The [battery reader](console.md#optional-native-reader) is optional. Run the checks for each helper on the target computer. Use the full ID printed by each build.

```sh
python3 -I tools/portable.py linux-arm64 --directory PATH_TO_ELECTRON_ZIPS --channel-helper CHANNEL_ID --power-helper POWER_ID
```

You can include a controller build in the same package. The [packager](../tools/preview_helpers.py) checks each selected build against its source file, executable, digest and target. It stores those bytes and a build record under `resources/host/`, or `Contents/Resources/host/` in a [local Mac app](#local-mac-app). For the latter, use the same options with `tools/mac_preview.py`.

[Check the package](#inspect-and-run) before use. A smoke check exercises the channel helper on disposable copies with simulated responses. Ordinary Windows and Linux launches use the included channel helper automatically. Battery and gamepad support stay off until requested. For example, on Linux run `./TeleOS-Universal --battery` to include battery readings.

- `--managed-installs` still requires a packaged channel helper. It remains explicit for the Mac development preview and for Boot. Use a [compatible volume](updates.md#shop-markers). You still review each install and update. An existing install keeps its channel when you quit.
- `--battery` uses the native power supply and internal battery reader for this session. Quit and launch normally to restore the default indicator.

The preview accepts no helper paths, checkout build IDs or GitHub CLI login. Keep personal libraries and other editions separate.

## After a playtest

If you tested a game for the player in this preview, select **Mark as Unread** in Game Details to restore the blue dot. You can also run the appropriate command from the extracted folder. Use the cartridge ID from `cartridge.xml`. The example uses the included Comet Run.

| Desktop | Command |
| --- | --- |
| Linux | `./TeleOS-Universal --mark-unread teleos.comet-run` |
| Windows PowerShell | `.\TeleOS-Universal.exe --mark-unread teleos.comet-run` |
| Mac archive | `./TeleOS-Universal.command --mark-unread teleos.comet-run` |
| Locally signed app on Mac | `"./TeleOS Universal Preview.app/Contents/MacOS/TeleOS Universal Preview" --mark-unread teleos.comet-run` |

Run a preview normally at least once before using this command. It uses only the preview’s library on this account. A running console handles the request itself. The command waits up to five seconds for its reply and exits without starting a browser session or opening a window. It returns 0 for a confirmed mark, 64 for an unknown ID or incorrect arguments and 74 if the write cannot be confirmed. Windows may show no terminal output. Check the dot on Home. A [checkout playtest](authoring.md#after-a-playtest) uses a separate library and command.

## What the checks establish

The [layout builder](../tools/preview_layout.py) verifies the upstream archive hash, native machine header, version and notices before reading the runtime. Windows and Linux follow the [manual Electron layout](https://www.electronjs.org/docs/latest/tutorial/application-distribution) under `resources/app`. The stock demo archive is omitted. Mac retains the original Electron bundle and uses a small shell launcher for the adjacent app. Only the expected internal framework aliases are allowed. Use the [distribution checklist](resources.md#check-the-distribution-notices) and `resources/NOTICES.txt` to locate the application license, notices for every selected resource and the runtime licenses.

The builder fixes entry order, timestamps and file modes. It reopens the finished archive and compares it to the working inventory before publishing a new content-addressed file. A conflicting destination stops the build. Compare repeat builds with the same Python and compression toolchain. Different compressors can produce different archive hashes for identical unpacked content.

The [startup check](../src/host/portable.cjs) reads a full payload digest, checks its target and verifies the application files before opening persistent state. It cannot authenticate itself or a replaced runtime. Keep the external check independent of the extracted app. The [checker](../tools/check_preview.py) expects a trusted build, a stable local folder and no concurrent writers.

## Local Mac app

For voluntary Universal development on a Mac, supply the original ZIP from the [runtime matrix](targets.md) and use Apple’s installed `codesign` tool. This [builder](../tools/mac_preview.py) works offline and signs only its own fresh output. On Apple Silicon run the following from the Universal checkout.

```sh
python3 -I tools/mac_preview.py macos-arm64 --directory PATH_TO_ELECTRON_ZIPS --smoke
```

Use `macos-x64` on Intel. Omit `--smoke` to build and verify the other Mac architecture without executing it. The default uses Comet Run. Append `--bundle bench` for an isolated Signal Bench test build. Each build prints a new location under `dist/` and a digest of the app inventory. There is no automatic installation or replacement.

The [layout](../tools/mac_layout.py) follows Electron’s [manual packaging instructions](https://www.electronjs.org/docs/latest/tutorial/application-distribution). The reviewed app goes into `Contents/Resources/app`. The stock demo stays out. The host and four helpers have distinct Universal names and bundle IDs. All 14 executable headers must match the CPU. The app verifies the payload, runtime notices, player agreement, disabled contributor default and empty locale directories before opening storage.

The builder signs nested code first and verifies each component, then checks the app with `codesign --verify --strict --deep --all-architectures`. See Apple’s [code signing guidance](https://developer.apple.com/library/archive/technotes/tn2206/_index.html). The smoke test launches only on the matching desktop and repeats the checks after exit. It uses a temporary home. An interactive launch uses the same independent Universal preview store as the portable launcher.

An ad hoc signature lets this check detect changes to sealed resources. It supplies no publisher identity, distribution certificate or notarization. Keep system protections enabled. The separate [installer experiment](installation.md) accepts the portable archive format only.

## Release blockers

The separate [installation checks](installation.md) use disposable test identities. This workflow provides no installer, update channel, authenticated distribution manifest, signing service, notarization or automated rollback. The pinned Apple Silicon Electron development binary carries an ad hoc signature. Strict bundle verification reported a missing resource seal on both the original development runtime and its unmodified packaged copy. Treat that check as failed. Shipping requires a reviewed [signing and verification process](https://www.electronjs.org/docs/latest/tutorial/code-signing), native fresh-machine tests and recovery tests for every intended release target. Reassess Chromium runtime hardening, sandbox availability, codec rights and platform notices before any distribution.
