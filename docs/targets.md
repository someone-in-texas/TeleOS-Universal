# Native verification and packaging

Target IDs in [targets.json](../targets.json) are inputs to the build and smoke commands. Inspect with `npm run targets`. Use a native Node 24 toolchain (minimum 22.12), Python 3.9+ and an interactive desktop. Use `py -3` instead of `python3` on Windows. No VM, container daemon, paid runner or signing credential is required for development.

| Target | Role | Provisional test floor | Build on any development host | Test only on the named native desktop |
| --- | --- | --- | --- | --- |
| windows-x64 | Primary | Supported Windows 11 x64 | `npm run build -- windows-x64` | `npm run smoke -- --built windows-x64` |
| windows-arm64 | Primary | Supported Windows 11 ARM64 | `npm run build -- windows-arm64` | `npm run smoke -- --built windows-arm64` |
| linux-x64 | Primary | Ubuntu 24.04 or Debian 13 amd64 | `npm run build -- linux-x64` | `npm run smoke -- --built linux-x64` |
| linux-arm64 | Primary | Ubuntu 24.04 or Debian 13 arm64 | `npm run build -- linux-arm64` | `npm run smoke -- --built linux-arm64` |
| macos-x64 | Unofficial development | macOS 14 Intel | `npm run build -- macos-x64` | `npm run smoke -- --built macos-x64` |
| macos-arm64 | Unofficial development | macOS 14 Apple Silicon | `npm run build -- macos-arm64` | `npm run smoke -- --built macos-arm64` |

These floors are hypotheses. [Electron's release README](https://github.com/electron/electron/blob/v45.8.2/README.md) includes Windows 10+, macOS Ventura+ and supported mainstream Linux releases. Review security support again at release time. On Linux test distribution desktop dependencies, glibc, GTK, NSS, graphics and window manager, X11 and Wayland, PipeWire/PulseAudio, user namespaces and [AppArmor restrictions](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/security/apparmor-userns-restrictions.md). Record an unavailable sandbox as blocked. Never disable the sandbox to pass a check.

## Bounded local matrix

1. Start with a clean checkout. Record the Git revision, OS, CPU and actual graphics/audio backend. Run `node -p "process.platform + ' ' + process.arch + ' ' + require('node:os').machine()"`. Compare with Windows System Information or `uname -m` on Linux and Mac. On Windows ARM use ARM64 Node and verify the actual process architecture in Task Manager. On Linux ARM use an aarch64 native system and verify the ELF header. Disable no system protections. A reported CPU string alone cannot rule out VM or emulation.
2. Run `npm ci --ignore-scripts`, `npm test` and `npm run targets`. The [lock](../package-lock.json) pins the JS download helper @electron/get 5.1.1 and native extractor @electron-internal/extract-zip 1.0.11. Verify the MSVC, glibc and universal Darwin modules exist using the matrix check. Native module loading must succeed on each real host. [Node archives](https://nodejs.org/dist/v24.24.0/) cover all six developer environments. The app ships no Node add-on in this probe.
3. Run the matching build and smoke commands above. Allow the first [runtime download](https://www.electronjs.org/docs/latest/tutorial/installation), then repeat offline. The smoke process has a 30-second limit. Report the structured result and any blocked permission or sandbox. Visually check `npm start`, the second status request, keyboard navigation, resize and exit. Check that scratch directories are removed. Record native, emulated, cross-build and manual results separately. No CI workflow starts billed jobs.
4. For dual-boot ARM hardware run the full procedure after booting each OS natively, including independent dependency installation. Never reuse node_modules across OS or CPU. Check real GPU, audio, sleep, storage, controllers and packaging explicitly as those features land. No emulated result counts toward either native target.

## Collect a local desktop report

Use a clean Git checkout at a known revision on the desktop being tested. Run the dependency and test steps above first. The ordinary smoke commands remain available while editing. The collector uses a committed revision so that another person can repeat the measurements.

```sh
npm run desktop:check -- --plan windows-arm64
npm run desktop:check -- --native windows-arm64
```

Replace `windows-arm64` with the matching ID from the table. Use `--plan` on any host to display the four commands without starting Electron. Use `--native` only after checking the machine and process yourself. The launcher compares [the machine type](https://nodejs.org/api/os.html#osmachine) with the Node and Electron targets. It also checks for [ARM translation](https://www.electronjs.org/docs/latest/api/app#apprunningunderarm64translation-readonly-macos-windows) where Electron exposes that information. No software check here proves that a system is physical.

In a virtual machine with the same CPU instruction set as the host, such as an ARM64 Linux guest on an ARM64 Mac, use `npm run desktop:check -- --virtualized linux-arm64` from inside the guest. Substitute the actual target. This mode runs the same checks and marks every observation as virtualized. Record the host hardware, virtual machine software, virtual display and unavailable devices separately when reviewing a report. A guest result carries no native credit. For CPU emulation or translation, use individual tests that support that environment and label them separately.

Run on Windows and Linux independently on a dual-boot laptop. Use a separate checkout, native dependencies and cache on each OS. The first launch may download the pinned Electron runtime. Each run uses a hidden probe, game checks, three game storage processes and the console in temporary profiles. No controller or power helper is enabled. The starter uses Signal Bench. To add Comet Run, [stage the approved assets](resources.md) and repeat with `--bundle official` at the end.

After all steps succeed the command writes a fresh `.local/desktop-*/result.json`. It includes the exact revision, UTC date, numeric OS version (kernel version on Linux), CPU architecture, runtime versions and either partial native or virtualized observations for the Platform inventory. It omits machine names, paths, raw logs, device strings and screenshots. Review it before sharing. A failed command or changed checkout produces no completed result. Keep failed checks in the record separately. A report can include unavailable WebGL or video results.

To validate a copy in TeleOS Platform run `python3 teleos.py results FILE`, replacing `FILE` with the path to that JSON file. Neither collecting nor validating updates the dashboard. Record the hardware model, connection, visible and audible observations and reference comparison separately before any parity review.

## Reproducible build boundary

`npm run build -- all` assembles the six content-addressed application directories and staged fixture sets without compiling or executing a foreign binary. It uses a reviewed file list, the locked Platform contract and a per-target build.json with runtime checksum and payload hashes. Reuse requires byte equality. A changed directory is preserved and rejected. These outputs require the development launcher and a matching Electron runtime. They are **not distributable installers**.

To verify an exact runtime ZIP offline use `python3 -I tools/archives.py linux-arm64 --directory PATH` with the unrenamed ZIP. Substitute any target ID. For an explicit network audit run `python3 -I tools/archives.py all --download`. This fetches six large ZIPs into memory, one at a time. It verifies each complete digest, required notices and PE, ELF or Mach-O machine header without extraction or execution. The initial December 23 audit passed these checks on all six and matched the npm checksums and GitHub release asset digests. Only the Apple Silicon macOS diagnostic ran natively during foundation work. No support or parity claim follows.

## Distribution path

Use the [standalone preview guide](previews.md) to package a selected payload with the locked native runtime for any row above. For a six-target offline build use `python3 -I tools/portable.py all --directory PATH_TO_ELECTRON_ZIPS`. Verify each extracted folder against its own inventory digest. Keep test results separate for native, emulated, manually inspected and unexecuted packages. These checks leave signing, release artifacts and recovery open.

Start with a signed Windows directory archive and a Linux tarball per CPU. Evaluate native installers and sandbox-aware packages separately. Keep the [Mac app](previews.md#local-mac-app) development-only. [@electron/packager 20.3.1](https://registry.npmjs.org/@electron/packager/20.3.1) is BSD-2-Clause and advertises those target outputs, but its [host list](https://github.com/electron/packager#supported-platforms) omits Linux ARM64. It is not a required dependency. Keep the manual layout available until any installer or cross-packaging tool is independently verified on both CPUs, including native installation and uninstall behavior. No runtime, native tool or controller library availability alone proves an installer works.

## Native game session checks

Run `npm run play:smoke -- TARGET` and, after [staging the reviewed export](resources.md), `npm run play:smoke -- --bundle official TARGET` alongside the diagnostic on each matching desktop. Use the same six target IDs and evidence rules. Hidden checks enable Electron offscreen painting so animation frames run even when the test window is never shown. Offscreen results do not measure visible frame pacing, controller latency or hardware acceleration.

The checks cover the page-world API, player count replies, request denial, HEAD, partial content, WebAssembly compilation, paused clocks, canceled callbacks, animation order, mode changes and media sleep. Tests mute output. Silent generated WAVE playback and decoding a bundled MP3 provide separate programmatic observations. Verify actual audio on an authorized machine before making an output claim. Test high DPI, real display transitions, independent file sheets, interruption, device changes and real controllers separately.

The same command mounts a separate generated page for document-start checks. Its first inline script and an imported module observe the API. A fullscreen launch with a held controller sees a neutral pad in the correct seat before the first game script. A reload during suspension sees a different pad, the current windowed state and the original player limit. A declared controller panel is replaced once. A cooperative timer continues during suspension. The check opens a developer log three times, verifies that it cannot see game storage or earlier log state, and tests a direct pointer click and keyboard-style selection. A same-ID fixture reopens inside the process to verify a synchronous close record, followed by an independent ID and an expected startup failure. All data disappears on process exit. This check does not establish persistence across application restarts.

A [local debugger](https://www.electronjs.org/docs/latest/api/debugger) pauses one synthetic document inside its close listener. The check measures the 1.5-second fallback, verifies that repeated Close requests retire the view once, rejects late host commands and reopens the same ID with the earlier test record. The result includes `closeFallback.milliseconds` and `closeFallback.closeWrite`. A paused handler can finish writing during teardown when the debugger detaches. A timeout neither guarantees nor reverses that write.

The `syntheticPads` result exercises four sparse slots inside the same fixture. It probes single-device changes, timestamp stability, one-shot short taps and expiry, the simulated verified HORIPAD layout, excluded players, connection edges and return to neutral. No physical controller is opened. Hardware identification, input latency, connection reliability and output remain separate tests.

The `syntheticRumble` check exercises the game API across the actual renderer boundary using a simulated motor. It verifies limits, pulse results, cancellation, exclusion, suspended access, unaffected snapshots and stale handles. Test the [optional native helper](controllers.md) separately on the matching OS and CPU.

### Compare the page API in two engines

`npm run play:smoke` uses the built game preload to run [two synthetic documents](../src/checks/api.cjs) on every target. Each document checks the first script, property descriptors, Home and controller routing, valid or malformed selectors, dynamic changes to the device picker and fullscreen controls, lifecycle events and sparse player input. A test clock covers tap ages of 0, 79, 80 and 81 ms. The check restores the original clock before retiring the page.

On a Mac with the Swift 6 toolchain run `node tests/webkit.cjs`. The [standalone check](../tests/BridgeCheck.swift) injects the [pinned Mac source](../reference/mac/README.md) at document start in WebKit using a [memory-only store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/nonpersistent%28%29). It loads the same two local pages and records the expected host messages. It uses no application bundle or personal data. Both checks validate the expected values and print the same ordered pair of `bridge` digests when the traces match.

The [scheduling check](../src/checks/scheduling.cjs) runs a managed and a cooperative document in each engine. Compare the `scheduling` hashes in that order. Each document cancels a pending frame and interval on suspension, cancels another frame from its sibling and schedules a nested callback. The managed clock waits for resume. The cooperative callbacks run during suspension. A promise resolves in both cases. Two dedicated workers, one loaded from the game and one from a blob, answer before and after resume without a TeleOS or Node API. Workers and other work outside the managed clock remain the game's responsibility.

The detached WebKit probe receives no display frames here. For these two documents alone, a small [test queue](../tests/webkit.cjs) supplies synthetic frame callbacks before and after resume. Its workers, timers and page bridge run in WebKit. Chromium uses actual offscreen frames. These observations cover callback order and cancellation. Visible timing, background throttling by the OS and network activity are separate checks.

This is a page API comparison with synthetic frames and chosen options. Native Mac message validation, the installed console, physical timing, devices and operating system behavior need separate testing.

After [staging the official bundle](resources.md), run `node tests/webkit.cjs --bundle official` and `npm run play:smoke -- --bundle official` on the same Mac. Each check also loads Comet Run. The WebKit check verifies each site file against the official profile and serves the captured bytes through a [local scheme handler](https://developer.apple.com/documentation/webkit/wkurlschemehandler). Its page runs the same accelerated pilot with media suspended. The checks require the same score on every course and the same lane and score at each of 9,875 replay samples. Compare the `tourDigest` values with each other and the pinned expectation in [comet-tour.cjs](../src/checks/comet-tour.cjs). Repeat both engines and review changed trajectories before accepting a new baseline.

### Rendering observations

The [rendering check](../src/checks/rendering.cjs) compiles WebGL 2 vertex and fragment shaders and reads two pixels across a color boundary. A trusted Chromium click resumes Web Audio. A tone reaches an analyser upstream of a silent gain node. The report includes 30 animation intervals, scale, two viewport sizes, a temporary emulated 2× display and selected [GPU feature states](https://www.electronjs.org/docs/latest/api/app#appgetgpufeaturestatus). The WebGL test classifies the reported [renderer](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info) inside the test document. Only the API family, software, unknown or unavailable reaches the report. These are hidden-renderer observations. Compare visible pacing, audio, real DPI and hardware acceleration separately.

The [video check](../src/checks/video.cjs) uses a [canvas capture stream](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/captureStream) and [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static) to generate an in-memory H.264 MP4. A new cartridge serves those bytes. Verify a partial request, timeline and dimensions, then decode three target colors after seeking in both directions. `mediaRange` records whether the player itself requested a partial response. Confirm pause and resume. No recording or test media file is committed.

An unavailable WebGL 2 context or MP4 recording or playback capability is reported separately as `unavailable`. A completed smoke run with either observation unavailable leaves that check open. Keep encoder diagnostics with the local log. Never infer licensing, device or codec support for another target from one binary.

### Comet Run 4.0.1

The official smoke check resizes the hidden window and samples the game's Canvas. One keyboard player and three synthetic pads start Quick Race. The test waits for the clock to move and exercises Player 4's boost. A pointer event on the canvas triggers Player 1's boost. Two sets of 120 animation intervals measure the four-player race with ordinary and reduced motion emulated. The report gives median, nearest-rank p95, maximum and the count over 34 ms. These are frame callback intervals in a hidden view.

The test then [requests 20 frames per second](https://www.electronjs.org/docs/latest/api/web-contents#contentssetframeratefps) on the offscreen view and emulates 1920 × 1080 at 2×. It checks that the moving scene reduces its resolution while the CSS size stays fixed. Pressing Escape must restore the 3840 × 2160 drawing buffer on pause. The original rate and viewport return after this check.

The test creates a disposable pilot through the Campaign UI and lets the game write its own flight checkpoint. A [second test pilot](../src/checks/comet-tour.cjs) steers and boosts in the unchanged simulation at accelerated speed. The pilot clears all 14 courses, earns 42 stars and buys 12 upgrades with game credits. The test retires the first session, rehashes the cartridge and reopens the checkpoint. It compares every best score, decodes each ghost and verifies that a lower score leaves the better recording in place. This run skips real-time drawing of the 14 courses. These checks have no access to personal saves.

Use `npm run play:smoke -- --bundle official --snapshot` for optional local game, log and race previews. They stay under an ignored preview directory and may include third-party art. Keep them out of commits. Visible window behavior, physical controllers and audio quality require additional checks.

`npm run storage:smoke -- --bundle official` runs the [six-file check](../src/checks/comet-files.cjs) across three launches. The cartridge opens a live checkpoint and a completed tour beside deliberately malformed, future-version and earlier 12-course examples. It labels the two unreadable records and displays the earlier pilot's 36 stars. A sixth pilot starts and resumes a separate flight. The test fills only the disposable origin up to its [Electron storage limit](https://github.com/electron/electron/blob/v45.8.2/patches/chromium/dom_storage_limits.patch) and attempts to lengthen the champion's name. It writes up to four temporary keys per batch, checks for a visible warning, removes only matching filler and compares the six saved strings before the flight continues. [Cleanup tests](../tests/comet-quota.test.cjs) cover smaller quotas, an unbounded store, conflicts, unexpected changes and storage failures. This tests browser quota exhaustion. Disk failure and sudden power loss remain separate checks.
