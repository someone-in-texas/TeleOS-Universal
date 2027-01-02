# Native verification and packaging

## Preview status

Start with the [source setup](../README.md#how-to-install) and a temporary library. Comet Run exercises Home and resume without a controller or a shop account. The development preview keeps settings and screenshots in the checkout. [Universal Saves](console.md#data-and-limits) live under your computer account and belong to the selected library. [Back up saves and Gallery](agent-install-instructions.md#before-changing-or-removing-a-copy) before moving or removing that copy.

Use these observations to choose what to try. Each describes a particular development build. See [hosted test coverage](verification.md#hosted-checks) for the four virtual desktops and [Platform’s dashboard](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/parity/README.md) for reviewed revisions when available. You can run Universal without Platform.

| Desktop | Software checks | Still to check |
| --- | --- | --- |
| Windows x64 | A Windows Server 2025 VM ran Comet Run, verified NTFS storage and reopened a relocated build. Both sessions closed with all three helpers active. | Windows 11 x64, real controllers, battery and display changes |
| Windows ARM64 | A Windows 11 VM passed the same checks, including play and shutdown with the controller, power and update helpers active. | Physical controllers, battery and display changes |
| Linux on x64 and ARM64 | Both CPUs ran the console and storage checks in Ubuntu 22.04 virtual desktops using X11 | Graphics including WebGL 2, audio, controller hotplug, sleep and display changes on each CPU |
| macOS | Development runs on Apple Silicon | Intel execution and distribution checks. [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) remains the recommended Mac edition. |

No target has completed parity review. Keep the sandbox enabled. If a check stops, record the failing step and the environment before retrying.

**Ubuntu users** may see a sandbox error at startup on 24.04. The hosted desktop tests use 22.04. Stop if the launcher reports this error. Leave system protections enabled and keep your existing installation.

## Candidate verification

Follow the [desktop job guide](verification.md) to run quick or full checks, inspect a particular Actions run or review its sanitized results.

See [the versioned checks](../vendor/contract/readiness/v1/policy.json) and the [locked source](../contract.lock.json). Use `python3 vendor/contract/readiness/v1/retest.py BASE_SHA HEAD_SHA --release` with full commit IDs. On Windows use `py -3`. Omit `--release` for routine development. Pure prose needs documentation and link checks. Code blocks, commands, shared dependencies, storage, device support, installation, packaging, workflow and unknown changes need wider verification. Repeat the core checks on every candidate, regardless of the preceding diff.

The **development preview** needs every critical check on all four primary targets plus comparisons, clean setup, documented limitations, preview labeling and publication review. **Stable** adds current Mac and Universal candidates, aligned contracts including saves, approved versions, distribution checks, explicit review and at least 95% of expected behavior per target. Review every remaining gap. **Coordinated** retains exhaustive native results on the exact revisions. Publication always needs separate permission.

An actual same-CPU virtual machine can demonstrate software behavior after review. A hosted job stays virtualized. A simulated pad can demonstrate input mapping. Keep pairing, motor output, TV, audio devices, power transitions and physical timing separate. Missing hardware must leave a safe fallback. Preserve earlier observations with their date, commit, scope and reason for relevance. Never treat a skipped, partial, translated, stale or legacy guest result as a pass. Report crashes, inaccessible controls, consent failures, data loss and unsafe recovery regardless of tier. Use the published Mac appearance and approved media as the default comparison.

## Development targets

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

In a virtual machine with the same CPU instruction set as the host, such as an ARM64 Linux guest on an ARM64 Mac, use `npm run desktop:check -- --virtualized linux-arm64` from inside the guest. Substitute the actual target. This mode runs the same checks and marks every observation as virtualized. Record the host hardware, virtual machine software, virtual display and unavailable devices separately when reviewing a report. A guest result carries no native credit. For a different CPU instruction set, select `--emulated` even if a virtual machine is also involved.

For example, on x64 Linux user space under CPU translation, run `npm run desktop:check -- --emulated linux-x64`. Record the translator, actual CPU, guest kernel and display separately. The check still requires a matching process and reported machine, and it preserves all time limits. A translator can report the target instruction set to both Node and the OS. Always choose the mode from the actual hardware and execution environment. Where Electron rejects translation, record the blocker. Leave its launch checks intact.

Run on Windows and Linux independently on a dual-boot laptop. Use a separate checkout, native dependencies and cache on each OS. The first launch may download the pinned Electron runtime. Each run uses a hidden probe, game checks, three game storage processes and the console in temporary profiles. No controller or power helper is enabled. The standard run uses Comet Run. Repeat with `--bundle bench` at the end for Signal Bench.

After all steps succeed the command writes a fresh `.local/desktop-*/result.json`. It includes the exact revision, UTC date, numeric OS version (kernel version on Linux), CPU architecture, runtime versions and partial native, virtualized or emulated observations for the Platform inventory. It omits machine names, paths, raw logs, device strings and screenshots. Review it before sharing. A failed command or changed checkout produces no completed result. Keep failed checks in the record separately. A report can include blocked WebGL or video results.

If the game or console process fails, the collector includes its last recognized stage and the time that stage began, when available. Run the printed command directly to see the sequence of `Game check` or `Console check` lines. Times are seconds since that check started. For example, `Game check +10.2s  Quick Race` marks the start of the race check, without implying that it finished. Keep full terminal output private.

A starter report covers 64 requirements. The official selection adds two Comet Run observations and two Gallery checks for previews and music. Both reports cover the page API, storage, rendering, the Home shelf, eight library orders, synthetic display changes, Power, Play Stats, screenshots and local game removal.

Both selections also test canceling a launch, losing focus before first play and resuming an old document with an unread update. The collector checks a sequence of synthetic controller polls, an inverted axis from an imported profile, menu actions, audio muting and an incompatible update from a simulated repository. A physical controller, audible cues and a live update still need separate checks.

The Home checks exercise status and focus, app and system motion reduction, music controls, shortcut conflicts and reset, help and the console log. The test clicks the update badge and returns to the same row in Settings. Separately, the game reports whether a text field has focus. Test hardware shortcuts, assistive software, sound, display scaling and saved preferences across launches on the intended desktop.

The [music check](../src/checks/menu-music.cjs) watches the loop players in the muted Home window. It checks that the Gallery track advances and releases its source when muted. Run `npm run console:smoke -- --bundle official --orbit` with the [optional resources](resources.md) to switch between two shops and verify that Home keeps its position. The [timing tests](../tests/sound.test.cjs) use a simulated clock to check fades and rapid changes. Listen to the transitions separately on the intended desktop.

Discover opens without a bundled shop in the starter. With the official selection, the test visits the five Gallery cards, restores focus after a shelf change and wraps a set of four screenshots. Both use temporary local shops and simulated public responses to check review, refresh, identity, bookmarks, removal and developer links. The official test also checks four featured previews after returning Home. The [collector](../tools/native-report.cjs) requires results for the selected bundle before recording these observations. Desktop controls, file choices, browser handoffs and battery events are synthetic. No report grants a parity pass.

To validate a copy in TeleOS Platform run `python3 teleos.py results FILE`, replacing `FILE` with the path to that JSON file. Neither collecting nor validating updates the dashboard. Record the hardware model, connection, visible and audible observations and reference comparison separately before any parity review.

### Check two displays

Use a fresh development checkout and run `npm run console -- --bundle bench`. The [Signal Bench counter](../vendor/contract/fixtures/Bench/site/bench.js) starts at zero every time the page loads. It can reveal an unexpected reload even when the game looks the same.

1. Start on the larger desktop. Move the window to a screen with a smaller work area. For example, 2560 × 1440 at 200% has less room than 1600 × 900 at 100%. Check the bottom hints and the right edge of Home. Record any manual resize.
2. Enter full screen with F11 (Control+Command+F on Mac). Open Signal Bench and send a test pulse. Look for **Pulse 1**. Check that pointer hits line up with the button. Capture the game with Ctrl+Shift+S (Command+Shift+S on Mac).
3. Return to Home with Ctrl+Enter (Command+Return on Mac). Check the suspended badge and resume. Send another pulse. Look for **Pulse 2**. Leave full screen and confirm the title, Home control and game are reachable.
4. If the test setup permits it, disconnect the secondary display during play. Record whether the desktop moved the window, whether play paused on a focus change and where audio went. Resume if needed. The next pulse should be **Pulse 3**. Reconnect and check both screens again.

In a window, try a fractional display scale such as 125%, 150% or 175%. Capture Home with Signal Bench selected. Without resizing, press **L**, wait for the Developer Log and capture again. Compare both PNG dimensions. The toolbar should appear above the entire page. When Chromium rounds each part up separately, the [capture code](../src/photos/capture.cjs) can remove one extra row from the toolbar padding. If it cannot confirm the scale, it keeps both images intact.

Open Gallery from Home and inspect the capture for missing edges and overlays. Note the saved image dimensions, desktop scale and window mode. Keep screenshots and display identifiers private. Repeat in a fresh session on each desktop, including X11 and Wayland separately on Linux. The hidden report cannot establish these observations.

In a fresh X11 session, take the first screenshot during play. Watch for a blank flash before the thumbnail and “Screenshot saved” appear. Check that a click through the confirmation reaches the game, that focus stays in the game and that switching away dismisses the confirmation. Repeat after returning to Home. Try with and without a desktop compositor where available. On Wayland the [alert moves away from the pointer](console.md#gallery).

## Reproducible build boundary

`npm run build -- all` assembles the six content-addressed application directories and staged fixture sets without compiling or executing a foreign binary. It uses a reviewed file list, the locked Platform contract and a per-target build.json with runtime checksum and payload hashes. Reuse requires byte equality. A changed directory is preserved and rejected. These outputs require the development launcher and a matching Electron runtime. They are **not distributable installers**.

To verify an exact runtime ZIP offline use `python3 -I tools/archives.py linux-arm64 --directory PATH` with the unrenamed ZIP. Substitute any target ID. For an explicit network audit run `python3 -I tools/archives.py all --download`. This fetches six large ZIPs into memory, one at a time. It verifies each complete digest, required notices and PE, ELF or Mach-O machine header without extraction or execution. The initial December 23 audit passed these checks on all six and matched the npm checksums and GitHub release asset digests. Only the Apple Silicon macOS diagnostic ran natively during foundation work. No support or parity claim follows.

## Distribution path

Use the [standalone preview guide](previews.md) to package a selected payload with the locked native runtime for any row above. For a six-target offline build use `python3 -I tools/portable.py all --directory PATH_TO_ELECTRON_ZIPS`. Verify each extracted folder against its own inventory digest. Keep test results separate for native, emulated, manually inspected and unexecuted packages. These checks leave signing, release artifacts and recovery open.

Start with a signed Windows directory archive and a Linux tarball per CPU. Evaluate native installers and sandbox-aware packages separately. Keep the [Mac app](previews.md#local-mac-app) development-only. [@electron/packager 20.3.1](https://registry.npmjs.org/@electron/packager/20.3.1) is BSD-2-Clause and advertises those target outputs, but its [host list](https://github.com/electron/packager#supported-platforms) omits Linux ARM64. It is not a required dependency. Keep the manual layout available until any installer or cross-packaging tool is independently verified on both CPUs, including native installation and uninstall behavior. No runtime, native tool or controller library availability alone proves an installer works.

## Native game session checks

Run `npm run play:smoke -- TARGET` and `npm run play:smoke -- --bundle bench TARGET` alongside the diagnostic on each matching desktop. Use the same six target IDs and evidence rules. Hidden checks enable Electron offscreen painting so animation frames run even when the test window is never shown. Offscreen results do not measure visible frame pacing, controller latency or hardware acceleration.

The checks cover the page-world API, player count replies, request denial, HEAD, partial content, WebAssembly compilation, paused clocks, canceled callbacks, animation order, mode changes and media sleep. Tests mute output. Silent generated WAVE playback and decoding a bundled MP3 provide separate programmatic observations. Verify actual audio on an authorized machine before making an output claim. Test high DPI, real display transitions, independent file sheets, interruption, device changes and real controllers separately.

The same command mounts a separate generated page for document-start checks. Its first inline script and an imported module observe the API. A fullscreen launch with a held controller sees a neutral pad in the correct seat before the first game script. A reload during suspension sees a different pad, the current windowed state and the original player limit. A declared controller panel is replaced once. A cooperative timer continues during suspension. The check opens a developer log three times, verifies that it cannot see game storage or earlier log state, and tests a direct pointer click and keyboard-style selection. A same-ID fixture reopens inside the process to verify a synchronous close record, followed by an independent ID and an expected startup failure. All data disappears on process exit. This check does not establish persistence across application restarts.

A [local debugger](https://www.electronjs.org/docs/latest/api/debugger) pauses one synthetic document inside its close listener. The check measures the 1.5-second fallback, verifies that repeated Close requests retire the view once, rejects late host commands and reopens the same ID with the earlier test record. The result includes `closeFallback.milliseconds` and `closeFallback.closeWrite`. A paused handler can finish writing during teardown when the debugger detaches. A timeout neither guarantees nor reverses that write.

The `syntheticPads` result exercises four sparse slots inside the same fixture. It probes single-device changes, timestamp stability, one-shot short taps and expiry, the simulated verified HORIPAD layout, excluded players, connection edges and return to neutral. No physical controller is opened. Hardware identification, input latency, connection reliability and output remain separate tests.

The `syntheticRumble` check exercises the game API across the actual renderer boundary using a simulated motor. It verifies limits, pulse results, cancellation, exclusion, suspended access, unaffected snapshots and stale handles. Test the [optional native helper](controllers.md) separately on the matching OS and CPU.

### Compare the page API in two engines

`npm run play:smoke` uses the built game preload to run [two synthetic documents](../src/checks/api.cjs) on every target. Each document checks the first script, property descriptors, Home and controller routing, valid or malformed selectors, dynamic changes to the device picker and fullscreen controls, lifecycle events and sparse player input. A test clock covers tap ages of 0, 79, 80 and 81 ms. The check restores the original clock before retiring the page. The launcher and collector require the two trace digests in the same order as the fixtures. The collector also records the controller panel, full-screen controls, synthetic file choices and log source fallback.

On a Mac with the Swift 6 toolchain run `node tests/webkit.cjs`. The [standalone check](../tests/BridgeCheck.swift) injects the [pinned Mac source](../reference/mac/README.md) at document start in WebKit using a [memory-only store](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/nonpersistent%28%29). It loads the same two local pages and records the expected host messages. It uses no application bundle or personal data. Both checks validate the expected values and print the same ordered pair of `bridge` digests when the traces match.

The [scheduling check](../src/checks/scheduling.cjs) runs a managed and a cooperative document in each engine. Compare the `scheduling` hashes in that order. Each document cancels a pending frame and interval on suspension, cancels another frame from its sibling and schedules a nested callback. The managed clock waits for resume. The cooperative callbacks run during suspension. A promise resolves in both cases. Two dedicated workers, one loaded from the game and one from a blob, answer before and after resume without a TeleOS or Node API. Workers and other work outside the managed clock remain the game's responsibility.

The detached WebKit probe receives no display frames here. For these two documents alone, a small [test queue](../tests/webkit.cjs) supplies synthetic frame callbacks before and after resume. Its workers, timers and page bridge run in WebKit. Chromium uses actual offscreen frames. These observations cover callback order and cancellation. Visible timing, background throttling by the OS and network activity are separate checks.

The [playback check](../src/checks/media.cjs) loads a silent clip in both engines. Its WebKit view belongs to a hidden window so the audio actually loads. The game pauses one track before Home and another in its suspend handler. Both stay paused on return. Reloading or replacing a source on Home keeps it stopped, even when the URL stays the same. A new play request on Home rejects with `NotAllowedError`. The original music resumes, including a track that received a redundant pause while the host already held it. To keep a track stopped, pause it in the synchronous `teleos:suspend` handler. Check `media` in the WebKit result. The game result should have `mediaClock` and `mediaInterruption` set to `true`. Use physical speakers or headphones for listening tests.

The same check starts five Web Audio contexts. It leaves one playing, pauses a second before Home and pauses a third in the suspend handler. While on Home it pauses the fourth and closes the fifth. On return only the first runs. A game can tell a host interruption (`interrupted`) from its own pause (`suspended`). An interruption can last through the focus callback while the audio device restarts.

Universal mutes the game on Home. A game that explicitly starts or resumes a Web Audio context there can still advance its clock. Stop scheduling sound in `teleos:suspend` and restart in `teleos:resume`. Avoid relying on the exact order of promise callbacks. In the WebKit comparison, a pause requested during the interruption finished after leaving Home. Chromium resolved the same request before leaving.

This is a page API comparison with synthetic frames and chosen options. Native Mac message validation, the installed console, physical timing, devices and operating system behavior need separate testing.

With the [included files](resources.md), run `node tests/webkit.cjs --bundle official` and `npm run play:smoke -- --bundle official` on the same Mac. Each check also loads Comet Run. The WebKit check verifies each site file against the [pinned starter inventory](../reference/comet-starter.json) and serves the captured bytes through a [local scheme handler](https://developer.apple.com/documentation/webkit/wkurlschemehandler). Its page runs the same accelerated pilot with media suspended. The checks require the same score on every course and the same lane and score at each of 9,875 replay samples. Compare the `tourDigest` values with each other and the pinned expectation in [comet-tour.cjs](../src/checks/comet-tour.cjs). Repeat both engines and review changed trajectories before accepting a new baseline.

### Rendering observations

The [rendering check](../src/checks/rendering.cjs) compiles WebGL 2 vertex and fragment shaders and reads two pixels across a color boundary. A trusted Chromium click resumes Web Audio. A tone reaches an analyser upstream of a silent gain node. The report includes 30 animation intervals, scale, two viewport sizes, a temporary emulated 2× display and selected [GPU feature states](https://www.electronjs.org/docs/latest/api/app#appgetgpufeaturestatus). The WebGL test classifies the reported [renderer](https://developer.mozilla.org/en-US/docs/Web/API/WEBGL_debug_renderer_info) inside the test document. Only the API family, software, unknown or unavailable reaches the report. These are hidden-renderer observations. Compare visible pacing, audio, real DPI and hardware acceleration separately.

The [video check](../src/checks/video.cjs) uses a [canvas capture stream](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/captureStream) and [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static) to generate an in-memory H.264 MP4. A new cartridge serves those bytes. Verify a partial request, timeline and dimensions. A complete playback must show red, green and blue frames in order. Use the observed presentation times to seek to red, blue and green and check the pixels again. This exercises both directions even when the recorder spends different amounts of time on each color. `mediaRange` records whether the player itself requested a partial response. Confirm pause and resume. No recording or test media file is committed.

An unavailable WebGL 2 context or MP4 recording or playback capability is reported separately as `unavailable`. The desktop collector marks WEB-09 blocked if the probe, game shader or video check is unavailable. Its summary counts blocked observations separately. A successful command can still report such a gap. Keep encoder diagnostics with the local log. Never infer licensing, device or codec support for another target from one binary.

During smoke tests only, the app listens for [unexpected GPU process exits](https://www.electronjs.org/docs/latest/api/app#event-child-process-gone). Chromium may restart the process and still draw the expected pixels. If an exit is reported during any step, the desktop collector adds a fixed warning to the method and marks WEB-09 blocked. The preview checker prints the warning even on success. Keep the original result, investigate the display environment and repeat both the affected check and the full desktop run. A warning during the storage sequence covers the whole sequence. Review local diagnostics separately, since a process killed before it can report an event may leave only a Chromium message.

### Comet Run

The offline starter is Comet Run 5.1.0. Also try upgrading a console with 5.0.0 already installed. Check that the older game keeps its pilots and that updating the game still needs a separate review. Keep results for earlier cartridges and builds separate. Record the installed game version and build digest for each run.

The official smoke check resizes the hidden window and samples the game's Canvas. One keyboard player and three synthetic pads start Quick Race. The test waits for the clock to move and exercises Player 4's boost. A pointer event on the canvas triggers Player 1's boost. Two sets of 120 animation intervals measure the four-player race with ordinary and reduced motion emulated. The report gives median, nearest-rank p95, maximum and the count over 34 ms. These are frame callback intervals in a hidden view.

The test then [requests 20 frames per second](https://www.electronjs.org/docs/latest/api/web-contents#contentssetframeratefps) on the offscreen view and emulates 1920 × 1080 at 2×. It checks that the moving scene reduces its resolution while the CSS size stays fixed. Pressing Escape must hold the adapted 1280 × 720 scene on pause. The desktop still presents at 3840 × 2160 with a separate full-resolution interface. The original rate and viewport return after this check.

The test creates a disposable pilot through the Campaign UI and lets the game write its own flight checkpoint. A [second test pilot](../src/checks/comet-tour.cjs) steers and boosts in the unchanged simulation at accelerated speed. The pilot clears all 14 courses, earns 42 stars and buys 12 upgrades with game credits. The test retires the first session, rehashes the cartridge and reopens the checkpoint. It compares every best score, decodes each ghost and verifies that a lower score leaves the better recording in place. This run skips real-time drawing of the 14 courses. These checks have no access to personal saves.

Use `npm run play:smoke -- --bundle official --snapshot` for optional local game, log and race previews. They stay under an ignored preview directory and may include third-party art. Keep them out of commits. Visible window behavior, physical controllers and audio quality require additional checks.

`npm run storage:smoke -- --bundle official` runs the [six-file check](../src/checks/comet-files.cjs) across three launches. The cartridge opens a live checkpoint and a completed tour beside deliberately malformed, future-version and earlier 12-course examples. It labels the two unreadable records and displays the earlier pilot's 36 stars. A sixth pilot starts and resumes a separate flight. The test fills only the disposable origin up to its [Electron storage limit](https://github.com/electron/electron/blob/v45.8.2/patches/chromium/dom_storage_limits.patch) and attempts to lengthen the champion's name. It writes up to four temporary keys per batch, checks for a visible warning, removes only matching filler and compares the six saved strings before the flight continues. [Cleanup tests](../tests/comet-quota.test.cjs) cover smaller quotas, an unbounded store, conflicts, unexpected changes and storage failures. This tests browser quota exhaustion. Disk failure and sudden power loss remain separate checks.
