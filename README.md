# TeleOS Universal

Development host for TeleOS cartridges. Windows x86-64, Windows ARM64, Linux x86-64 and Linux ARM64 are equal primary targets. The development probe is not a released console.

[TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) is the official, recommended Mac experience. Universal on Intel Macs and Apple Silicon is permitted for development and voluntary unofficial testing. On a Mac the console offers **Get TeleOS for Mac** and **Continue with Universal** on first launch. You can dismiss the notice and keep testing. The choice stays in the active Universal profile.

Use a native Node.js 24 installation (minimum 22.12) and npm. From this directory run the following checks.

```sh
npm ci --ignore-scripts
npm run targets
npm test
```

The lockfile and [matrix](targets.json) pin Electron and the release archive digests. These checks compare configuration with npm's embedded checksum table and inspect the extractor package. They do not run a foreign binary. No sibling repositories or workspace preferences are required.

For a [local desktop report](docs/targets.md#collect-a-local-desktop-report), preview the checks with `npm run desktop:check -- --plan windows-arm64`. Replace the target ID to suit the computer. On physical hardware, confirm its native OS and CPU before repeating with `--native` in place of `--plan`. In a virtual machine with the same CPU architecture as the host, use `--virtualized` for a separate guest report. If the CPU is emulated, select `--emulated`. Reports stay in ignored local storage. No command uploads test data.

## Stage a resource bundle

Run `python3 -I tools/resources.py stage --profile fork --out sample` in a fresh checkout, or use `py -3` in place of `python3` on Windows. Python 3.9+ is needed for building resources and the test suite. [Offline builds](docs/resources.md) use the locked Platform contract and redistributable fixtures without npm, network access or a sibling checkout.

## Try the console

```sh
npm run console:smoke
npm run console
```

These run a hidden check and an interactive development console with Signal Bench. Use the arrows, Enter, Escape and mouse. Press **I** for details and **G** for All Games. During a game, press **Ctrl+Enter** or **⌘Return** to suspend and go Home. Select the game to resume. Escape stays with the game. See the [console guide](docs/console.md) for controls, storage and current limits.

After [staging the official selection and optional presentation assets](docs/resources.md), use `npm run console -- --bundle official --theme` to play the unchanged Comet Run, open its log and browse the Game Gallery offline. Omit `--theme` to use the built-in landscape. Either build can [add public GitHub shops](docs/console.md#add-a-public-shop) for offline browsing. [Daily shop checks](docs/console.md#gallery-checks) are optional and start off.

Use Discover to [review and install a local package](docs/console.md#installing-a-local-package) in Universal. Add `--orbit` after preparing the [local shop example](docs/resources.md#optional-offline-shop-example) to try Orbit Relay or the Orbit Pad mapping. [Offline validation](docs/resources.md#offline-shop-validation) also works on the included fixtures without Electron.

For [optional controller testing](docs/controllers.md), build the pinned SDL helper on the matching OS and CPU. Virtual tests run without physical controllers. Real gamepad access requires an explicit opt-in.

**Settings → Updates** can [check public package versions](docs/console.md#update-checks). Check Now and daily checks each require a source review. Daily checks start off. Games start offline unless you explicitly allow access for that launch. An explicit local [channel helper](docs/updates.md#shop-markers) enables the update checks, [direct GitHub imports](docs/console.md#add-from-github), [pinned shop exports](docs/console.md#installing-a-gallery-package) and [reviewed shop updates](docs/console.md#updating-a-gallery-package) with recovery copies. Private repositories and automatic installation are unavailable.

**Local state.** The interactive console keeps preferences, statistics and game data in ignored `.local/console-v1/`. Keep that directory safe. It has no Git backup. Every smoke check uses disposable data. These development commands never open a Mac installation or a personal library.

## Run the desktop diagnostic

```sh
npm run smoke
npm start
```

The first launch downloads the pinned native Electron ZIP. Subsequent launches can run offline with that cache and installed dependencies. Close the diagnostic window to exit. The launcher gives each run a fresh profile under ignored `.local/tmp/`. It does not start a web server, read a game library, change system permissions or reuse the Mac app's identity. Always use the launcher for this development build.

The smoke command starts a hidden sandboxed page, exercises the status button twice including its initial request, checks the renderer boundary, popup and location denials, and reports a WebGL 2 pixel separately. An unavailable GPU is unverified. An incorrect pixel fails. Add `-- --snapshot` to save just this window in a fresh ignored preview folder. Tests require a graphical desktop for the Electron smoke check only. Use `npm run smoke -- windows-arm64` on that native target, substituting any ID from `npm run targets`.

## Build the probe

Use `npm run build -- all` for the six deterministic application payloads and `npm run smoke -- --built` to exercise the current native payload. See the [target and packaging matrix](docs/targets.md) and [architecture decision](docs/architecture.md). A payload is a development input to the launcher. No installer or release is published.

To bundle a runtime for a clean desktop, see [standalone development previews](docs/previews.md). For example, `python3 -I tools/portable.py windows-arm64 --download` fetches the pinned Windows ARM64 runtime and builds an unsigned test ZIP. Check the original build hashes before running a preview. These copies keep data separate from the checkout.

For local development on a Mac, the [Mac app check](docs/previews.md#local-mac-app) builds a separate Universal preview, verifies the ad hoc signature and can exercise the console in a disposable home. The preview has no distribution identity.

Run `node --test "tests/system-*.test.cjs"` to exercise the [installation and recovery checks](docs/installation.md) with disposable releases. These checks leave production signing and native installer integration open.

## Create or review a project

Use the [authoring guide](docs/authoring.md) to work on one personal game, mapping or shop, check the required tools and verify its own Git root. Keep projects separate from console state.

## Inspect a cartridge

Run `npm run cartridge:check -- vendor/contract/fixtures/Bench` or supply a folder or its `cartridge.xml`. The [local checker](docs/resources.md#local-cartridge-validation) reads the declaration and its resources without executing a game, installing software or starting Electron.

To play your own trusted project, run `npm run console` and [add a local game](docs/console.md#add-a-local-game) in a normal window. This keeps a reference to the reviewed folder. [Internet access](docs/console.md#game-internet-access) requires a separate decision each launch. Give each independent game a unique ID to keep saves separate.

In Discover, [add a local shop](docs/console.md#add-a-local-shop) to browse a reviewed project, preview local media and keep a wishlist. The included Signal Shop fixture works without a network connection.

## Play a reviewed offline cartridge

```sh
npm run play:smoke
npm run play
```

These commands build the native development payload with Signal Bench, then launch it hidden for checks or in its own window. Press Enter twice, switch away and back, then press Enter again. Expect **Pulse 3**. Close the window to exit. Each launch uses disposable storage. Progress is discarded when the process ends.

After [staging the pinned official selection](docs/resources.md), use `npm run play:smoke -- --bundle official` or `npm run play -- --bundle official` for the original Comet Run. Both commands accept a native target ID after the bundle label. A build for a different OS or CPU needs a matching desktop to run. No arbitrary folders, browser profiles, catalog downloads or hardware permissions are needed.

Use **⌘L** on Mac or **Ctrl+L** on Windows and Linux to open the developer log while playing. The game pauses in place. Up and Down scroll, Left and Right cycle controls, Enter activates, X reloads, and Escape returns through dialogs and history. The log has separate temporary storage and no game API. Use the start link to resume.

On a development Mac with Swift 6, [compare the page API and tour](docs/targets.md#compare-the-page-api-in-two-engines) against the original bridge in WebKit. Neither check requires a Mac console installation.

### Check saves across restarts

Run `npm run storage:smoke` or `npm run storage:smoke -- --bundle official`. Three native processes share one temporary test store. They check a local storage value written at close and an IndexedDB record updated on the second launch. The official run also checks [six Comet Run files](docs/targets.md), including a failed save at the browser storage limit. The launcher removes its test directory after the last process exits.
