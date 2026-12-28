# Develop and test TeleOS Universal

To play or make a game, start with the [console guide](../README.md). For work on the host, read [AGENTS.md](../AGENTS.md) and the [architecture decision](architecture.md) first. Run commands from the root of a trusted checkout. Use a graphical desktop for Electron and Python 3.9+ for builds and the test suite. Check that `py -3` on Windows or `python3` on Linux and macOS selects the intended interpreter.

## Check a checkout

Use [candidate verification](targets.md#candidate-verification) for a release review and [reproduce a desktop job](verification.md) in a fresh clone. The vendored policy, change map and validator work offline. Installing, playing and making games never require a Platform checkout, a GitHub account for reporting or a release workflow.

Use native Node.js 24 and npm for candidate verification. From this directory run the following checks.

```sh
npm ci --ignore-scripts
npm run targets
npm test
```

For a local check on the oldest supported launcher, Node.js 22.12 [requires an explicit SQLite flag](https://nodejs.org/download/release/v22.12.0/docs/api/sqlite.html). Use `node --experimental-sqlite --test "tests/*.test.cjs"` in place of `npm test` on that version. Playing and making games need no extra flag. The console runs the save catalog in Electron.

For a quick comparison with the pinned Mac behavior, run `node --test tests/recorded.test.cjs`. This checks controller input, update rules, cartridge manifests and asset requests on the current host. See [the comparison procedure](../reference/mac/README.md#run-the-recorded-mac-comparisons) for a direct Swift run or an intentional refresh.

The lockfile and [matrix](../targets.json) pin Electron and the release archive digests. These checks compare configuration with npm's embedded checksum table and inspect the extractor package. They do not run a foreign binary. No sibling repositories or workspace preferences are required.

For a [local desktop report](targets.md#collect-a-local-desktop-report), preview the checks with `npm run desktop:check -- --plan windows-arm64`. Replace the target ID to suit the computer. On physical hardware, confirm its native OS and CPU before repeating with `--native` in place of `--plan`. In a virtual machine with the same CPU architecture as the host, use `--virtualized` for a separate guest report. If the CPU is emulated, select `--emulated`. Reports stay in ignored local storage. No command uploads test data.

## Check Universal Saves

Read the [game contract](game-saves.md) and [player procedure](save-data.md). Use only the disposable test profile. The vendored API 1 suite and the native adapter suite can run independently.

```sh
node --test vendor/contract/saves/v1/conformance.cjs
node --test tests/saves.test.cjs
python3 -I tools/official.py --check
npm run play:smoke -- --bundle official macos-arm64
npm run storage:smoke -- --bundle official macos-arm64
npm run console:smoke -- --bundle official --snapshot macos-arm64
```

Select your actual target. The offline official bundle is a prerequisite for Comet Run. The [starter inventory](../reference/comet-starter.json) pins the standalone game, including its six-slot validator and unchanged Home cover. Test first launch, removal, Gallery reinstall and pilot continuity with `node --test tests/comet-starter.test.cjs`. The base reference remains pinned. Use the ordinary console smoke on the sample bundle too. Keep the long simulated handoff test separate from evidence on two physical machines.

In a normal window, try File 02 to File 05 and back, a full set of occupied files, a canceled replacement, a restored version, an interrupted backup and a gallery conflict. Use a physical controller to inspect every detail and try to confirm a restricted operation. Verify the desktop-only explanation and unchanged data. Record native Windows and Linux x64 and ARM64 separately from emulation. Mac Universal runs are development checks.

## Stage a resource bundle

Run `python3 -I tools/resources.py stage --profile fork --out sample` in a fresh checkout, or use `py -3` in place of `python3` on Windows. [Offline builds](resources.md) use the locked Platform contract and redistributable fixtures without npm, network access or a sibling checkout.

To [preview a fork on Home](resources.md#preview-a-fork-on-home), try `npm run console:smoke -- --profile minimal` for a controller-only bundle. Custom source profiles use separate libraries. The standard checks below continue to use the pinned bundles.

## Link a development build to this checkout

Ordinary play and personal game projects need no link. To check that the local development build still belongs to the intended checkout, use the following commands on the target computer.

```sh
npm run build -- --linked
npm run console:smoke -- --linked
npm run console -- --linked
```

Each command defaults to this computer. Supply the same resource selection to all three, for example `--profile minimal` or `--bundle bench`. The test still runs in a disposable library. The interactive command uses the usual library for this checkout and selection.

The [development record](../tools/linked-build.cjs) stays under `.local/linked-<digest>/link.json`. It contains the target, full build digest, intended `MyCartridges` path and a local HEAD value when available. The note records a commit ID from a direct Git directory. It makes no claim about local edits. Some worktrees and unsupported ref formats have no value. Universal skips remote addresses and never follows a Git directory pointer or runs Git for this check.

At launch Universal derives these values again. It compares the record byte for byte without using its contents to choose a directory, command or package. After moving a checkout, switching revisions or changing the build, inspect the selection and repeat the linked build step. If an existing record differs, review it first. The command preserves it. Ordinary portable builds omit the record and carry no local library. Keep the entire `.local` folder private.

## Run both console checks

Use `npm run console:smoke` to test Comet Run. For an isolated [Signal Bench check](agent-console-development.md), append `-- --bundle bench`. Each `Console check` line names the next step and the elapsed time since the first check. If the launcher times out, note the last step and the options you used. Only a complete summary and a successful exit confirm the run.

```sh
npm run console:smoke -- --bundle official --snapshot
npm run console -- --bundle official
```

The second command opens the interactive console with Comet Run, its log and the Game Gallery. Use `--plain` for the diagnostic landscape without Home audio. Add `--orbit` to try Orbit Relay and the Orbit Pad mapping after preparing the [local shop example](resources.md#optional-offline-shop-example). [Offline shop validation](resources.md#offline-shop-validation) also works on the included fixtures without Electron.

For [optional controller testing](controllers.md), build the pinned SDL helper on the matching OS and CPU. Virtual tests run without physical controllers. Real gamepad access requires an explicit opt-in. For the native channel helper and more test combinations, see [console verification](console.md#verification).

## Run the desktop diagnostic

```sh
npm run smoke
npm start
```

The first launch downloads the pinned native Electron ZIP. Subsequent launches can run offline with that cache and installed dependencies. Close the diagnostic window to exit. The launcher gives each run a fresh profile under ignored `.local/tmp/`. It does not start a web server, read a game library, change system permissions or reuse the Mac app's identity. Always use the launcher for this development build.

The smoke command starts a hidden sandboxed page, exercises the status button twice including its initial request, checks the renderer boundary, popup and location denials, and reports a WebGL 2 pixel separately. An unavailable GPU is unverified. An incorrect pixel fails. Add `-- --snapshot` to save just this window in a fresh ignored preview folder. Use `npm run smoke -- windows-arm64` on that native target, substituting any ID from `npm run targets`.

If you see `Runtime output stayed open after exit`, the runtime stopped but another process kept its output open for more than two seconds. The launcher closes its end and reports failure. Repeat the check in a fresh desktop session and investigate any helper still running. A delayed output stream cannot count as a passing check.

## Build the probe

Use `npm run build -- all` for the six deterministic application payloads and `npm run smoke -- --built` to exercise the current native payload. See the [target and packaging matrix](targets.md) and [architecture decision](architecture.md). A payload is a development input to the launcher. No installer or release is published.

To bundle a runtime for a clean desktop, see [standalone development previews](previews.md). For example, `python3 -I tools/portable.py windows-arm64 --download` fetches the pinned Windows ARM64 runtime and builds an unsigned test ZIP. Check the original build hashes before running a preview. These copies keep data separate from the checkout.

For local development on a Mac, the [Mac app check](previews.md#local-mac-app) builds a separate Universal preview, verifies the ad hoc signature and can exercise the console in a disposable home. The preview has no distribution identity.

Run `node --test "tests/system-*.test.cjs"` to exercise the [installation and recovery checks](installation.md) with disposable releases. These checks leave production signing and native installer integration open.

## Create or review a project

Use the [authoring guide](authoring.md) to work on one personal game, mapping or shop, check the required tools and verify its own Git root. Keep projects separate from console state.

## Inspect a cartridge

Run `npm run cartridge:check -- vendor/contract/fixtures/Bench` or supply a folder or its `cartridge.xml`. The [local checker](resources.md#local-cartridge-validation) reads the declaration and its resources without executing a game, installing software or starting Electron.

To play your own trusted project, run `npm run console` and [add a local game](console.md#add-a-local-game) in a normal window. This keeps a reference to the reviewed folder. [Internet access](console.md#game-internet-access) requires a separate decision each launch. Give each independent game a unique ID to keep saves separate.

In Discover, [add a local shop](console.md#add-a-local-shop) to browse a reviewed project, preview local media and keep a wishlist. The included Signal Shop fixture works without a network connection.

## Play a reviewed offline cartridge

```sh
npm run play:smoke
npm run play
```

These commands build the native payload with Comet Run, then launch it hidden for checks or in its own window. Close the window to exit. Each launch uses disposable storage. Progress is discarded when the process ends.

For the diagnostic game, use `npm run play:smoke -- --bundle bench` or `npm run play -- --bundle bench`. Press Enter twice, switch away and back, then press Enter again. Expect **Pulse 3**. Both commands accept a native target ID after the label. No other repository or hardware permissions are needed.

Use **⌘L** on Mac or **Ctrl+L** on Windows and Linux to open the developer log while playing. The game pauses in place. Up and Down scroll, Left and Right cycle controls, Enter activates, X reloads, and Escape returns through dialogs and history. The log has separate temporary storage and no game API. Use the start link to resume.

On a development Mac with Swift 6, [compare the page API and tour](targets.md#compare-the-page-api-in-two-engines) against the original bridge in WebKit. Neither check requires a Mac console installation.

### Check saves across restarts

Run `npm run storage:smoke` or `npm run storage:smoke -- --bundle bench`. Three native processes share one temporary test store. They check a local storage value written at close and an IndexedDB record updated on the second launch. The official run also checks [six Comet Run files](targets.md), including a failed save at the browser storage limit. The launcher removes its test directory after the last process exits.
