# Checking a Universal candidate

These instructions are for host maintainers. Players and game authors can use the [console guide](../README.md). No Platform checkout or automated workflow is needed to run the console.

## Reproduce one desktop job

Windows and Linux offscreen console checks use Electron's [software output device](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering#software-output-device) for captures. This avoids the GPU readback path that was interrupted on hosted x64 desktops. Check `softwareOutput` on source and packaged consoles. The independent game, shader, media, storage and launch probes use normal graphics settings, as do interactive windows. Keep every unexpected graphics exit visible. Verify accelerated Home rendering and physical display behavior separately.

Both suites run [the launcher storage test](../tests/save-location.test.cjs). Four processes open the real save catalog using synthetic account folders. Each launch gets a new browser home. The check removes that home after exit, reopens the first pilot, checks a second library is empty and verifies the original pilot again. Run `node --test tests/save-location.test.cjs` to repeat it without touching a player profile.

Use a fresh disposable clone per invocation. Select a reviewed commit, leave the tree clean and run from its root. The runner replaces installed npm dependencies, prepares disposable profiles and writes to new directories. Never point it at your installation, a personal library or an existing backup.

Install Git, native Node.js 24 with npm and 64-bit Python 3.9 or later. Full tests also need a native C++ toolchain, CMake and `tar`. Use a matching Visual Studio developer shell on Windows and a non-root graphical session on Linux. Verify the actual host and process CPU. Do not force a different architecture or turn off the sandbox.

```sh
git rev-parse HEAD
git status --short
python3 -I tools/readiness.py quick linux-x64 --execution native
```

In a second clean clone, choose the matching [target](targets.md#development-targets). Use `py -3` in place of `python3` on Windows. Select `--execution virtualized` in a matching-CPU VM. Translated or cross-compiled checks cannot supply these results.

```sh
python3 -I tools/readiness.py full linux-x64 --execution native --download
```

Quick installs with `npm ci --ignore-scripts`, verifies the contract and tools, runs focused regressions and launches the locked runtime under normal protections. Both modes may need network access to install dependencies and verify Electron. Full runs all tests, both Signal Bench and Comet Run [desktop probes](targets.md#collect-a-local-desktop-report), each native helper, their combined check and a separate smoke test of the unpacked unsigned archive. It exercises offline play after staging. The offline build checks require both the Comet Run selection and all six Signal Bench targets. Full verification checks the hashes of the [Orbit Arcade fixture](../tests/fixtures/orbit/) before staging it in the disposable checkout. This shop stays out of ordinary builds. `--download` permits retrieval of the locked SDL source. Omit it if that archive is already cached. No game catalog or private checkout is used to supply those files.

Read `out/evidence/report.json`. A partial report, unexpected skip, missing file, unknown CPU or failing command needs investigation. Inspect raw diagnostics in the new `.local/readiness-*` directory only on that machine. Do not share this directory, the contents of `.local/desktop-*`, captures, personal files or software archives. Keep unsigned builds private. Remove only the disposable checkout after reviewing the results.

### Keyboard and accessibility

Run `npm run console:smoke`, then repeat with `-- --bundle bench` for [Signal Bench](agent-console-development.md). Both runs must finish with `coreAccess`, `theme` and `music` set to `true`. Repeat with `-- --plain` to check the diagnostic fallback. Expect `theme` to be `false` in that run. Each checks keyboard activation and inspects Chromium's accessibility tree in memory. Home must identify the new, suspended and updated game. The [required panels](../src/checks/accessibility.cjs) include the library, Settings, Save Data, Gallery, shops, update review, controller setup, Compatibility Check and Power. A dialog must own focus, have named controls and hide the background from the tree. Missing inspections fail the run.

Repeat on the desktop with a screen reader. Listen for one announcement of the selected game and its status. Check the focused action after opening each panel and returning with Back. Preview a Compatibility Check report, return to results and reopen it with Enter. Check the same content appears and cancel without exporting. Record the actual assistive software and display settings privately. Automated tree checks cannot establish what the reader spoke.

### Capture and resume

Run `node --test --test-concurrency=1 tests/save-checkpoints.test.cjs tests/session.test.cjs tests/capture.test.cjs tests/sound.test.cjs`. These focused tests use temporary storage, synthetic pilots and simulated renderer replies. They exercise both sides of the 1,200 ms checkpoint deadline, rejected input, rollback and a late reply after resume.

In the console check, Controllers may appear before the final save finishes. Wait for the same pending save and compare the committed file with the suspended flight. A successful transition or an older valid slot cannot prove that the latest progress was saved. Keep every warning and the original failed observation when repeating a check.

If a check stops during suspension, record the last reported step and the exact package. **Checkpoint callback timeout** means the original timer won. **Checkpoint callback rejection** means the renderer rejected its request. **Missing checkpoint payload** means it supplied no usable response. **Unconfirmed checkpoint save** means the host could not confirm the write. **Suspended flight comparison** checks the live flight against the stored slot. A stage label identifies where to investigate. It cannot establish data loss or the underlying cause. Keep raw game output private.

On each target, use an empty file in a disposable library. Capture during a flight, open Controllers, resume and save. Repeat with a pause before Home. Close the game, inspect Save Data, then reopen the file and compare the course and time flown. For music, mute and unmute Home, enter a shop and return just as Home loops. Listen for overlapping players, restarts or dropouts. Keep on-device observations separate from renderer checks.

### Cold starts and progress

Run `npm run storage:smoke` and `npm run storage:smoke -- --bundle bench`. Each run starts three separate processes. The first writes existing-format settings, a remapped shortcut and a cleared shortcut. The second reads and edits the settings through the console menu. The third checks the persisted values and untouched keys.

The official run opens one synthetic pilot with the real save bridge, verifies one import without a confirmation handler, and reopens it to check the original bytes and the absence of a second notice.

It also records a 40-second Comet Run flight in a separate temporary vault. It reloads the 12,900-point pilot, finishes the course and reopens it at 33,460 points with three stars, 113 credits, a 450-sample ghost and no active flight. The full payloads must match the frozen v1 checkpoints. This runs alongside the six-file migration, cancellation and recovery checks. It uses no personal saves.

For a manual check, open a game with one readable synthetic pilot and no prior Save Data in a disposable profile. In full screen, expect **1 save imported** once, with no prompt or loss of input. Check that the original stays intact, the pilot loads and a cold relaunch shows no notice. In a normal window, repeat in a fresh profile with a damaged second file. Expect a review with **Cancel** selected. Verify cancellation keeps the original files active and continuing on another launch protects the damaged slot.

The starter run also moves a tiny synthetic game between launches, then reopens it with a different title under the same game ID. It must retain the original browser data.

### What the full check verifies

Keyboard checks move between the first game and Add Game in the Home renderer at 850 × 510 and 1920 × 1080. They verify the accessible name and space for the focus ring. A local test shop requests black text and black accents. Its labels and focus outline must stay bright while navigating with reduced motion. A simulated viewport cannot verify the physical display or a screen reader.

The Signal Bench and Comet Run consoles each update a suspended game’s title, date, version and entry. Play Stats must show the new title. The old document resumes until a fresh launch. The suite also checks the playtest command with the console open and closed. Gallery tests cover previewing all eight filters, cancelling, comparing and saving a separate copy without changing the original.

While a game is running and again while suspended, the tests simulate entering, cancelling and leaving full screen. Check the game’s display state and the window manager separately on real hardware.

The build check compares linked and portable output and runs a relocated package. Authoring checks create a disposable game, mapping and shop. They also require the Git checks below to verify the project boundary and optional website review.

The Windows combined check uses `--split-console`. It runs two isolated consoles in sequence, each with a **90-second limit**, so two Electron processes do not compete for a small desktop during startup and shutdown. Both use the same linked official build, theme, Orbit example, virtual SDL controllers, power service and channel helper. One follows play, Settings, Save Data, Gallery and controller handoffs. The other starts a fresh library, connects four virtual controllers, installs games, tests updates and shuts down. Each checks isolation and the accessibility tree for its own screens. Both must exit successfully. The launcher rejects missing or duplicate results, mismatched targets and late exits before it issues the complete report. The report checker requires the `split` schedule, the target CPU and both exits in order on x64 and ARM64. A missing battery can produce a valid hidden reading. A failed helper cannot. For a separate concurrency stress test, replace `--split-console` with `--parallel-console`. That test still shares one 90-second limit across both launches and reports `parallel`. Keep its results separate from a normal session.

On Windows, the individual virtual controller, power and update checks each use one continuous session. The 90-second timer starts at launch. The console must reach Home, resume the game, complete virtual input when enabled and reach Local games within that time. Only then can it use up to 30 additional seconds to finish the library and shut down. The 120-second limit also starts at launch. No repeated message can restart either timer. Look for a line about the library limit if a helper used this extra time. The combined sessions, extracted preview and individual screen deadlines are unchanged.

The controller check reads the Player 2 card first. It uses the game API to admit the second player and return to solo play. That must clear the first card. A fresh guest press during Player 1’s rumble must bring up a new card. Disconnecting Player 4 must leave the effect and the four-second Home shortcut intact. The check uses Home while the shortcut is active and confirms that the correct seat receives focus and the motor stops.

Each helper also exercises shop management. Fixed stage names distinguish import, audio, navigation, links, refresh, installation, offline launch and closing the game. A timeout in a power run during one of these steps needs investigation at that step. It does not establish that a power reading failed.

Home still has 15 seconds to load the page, open the toolbar and receive a renderer acknowledgment. On failure, `home-page`, `home-toolbar` and `home-renderer` identify signals still missing. These run before power or controller startup. A failure in a helper job does not by itself identify a broken device. If `runtime-during-tests` appears, check unit test imports before diagnosing a missing archive. Only the launcher should prepare Electron in the verified cache. Reproduce the fault in a fresh checkout.

In the standard Windows check, the library session closes before play begins. Look for separate library and play exit times. `session-exits` means the launcher’s two exit records were missing, duplicated, out of order, late or unsuccessful. `missing-cmake` means the build environment needs CMake on its command path. Check that tool in the same shell before the next full run. Only the optional stress test starts play as soon as the library reaches Home. A failure to start Home or read power is reported separately from a missing result. Neither test retries a failed check.

After staging the official content, use the target and the three build IDs from the same checkout. The full verification script handles this automatically.

```sh
npm run build -- TARGET --bundle official --orbit --linked
npm run console:smoke -- --bundle official --orbit --linked --virtual-controllers PAD_ID --power POWER_ID --channels CHANNEL_ID --split-console TARGET
```

Omit `--split-console` for a single continuous session. To reproduce resource contention, replace it with `--parallel-console` to run both isolated consoles concurrently under the original shared 90-second limit. Linux, optional macOS, screenshots, individual helpers and the relocated preview retain their continuous sessions. Keep any earlier deadline failures with their original revision.

### Source changes and release notes

Run these on a disposable checkout before the native checks.

```sh
npm run shop:check -- --gallery
node --test tests/gallery-source.test.cjs tests/source-moves.test.cjs tests/source-approval.test.cjs tests/source-controller.test.cjs tests/source-install.test.cjs tests/menu.test.cjs
```

The fixtures restore the old Gallery’s actual IDs, subdirectory, pin and reviewed manifest. Check that 1.2.7 is rejected and 1.2.12 leaves one pending game across both shelves. Start separately from 1.2.8 with the move pending or accepted. A refresh must preserve that decision, retain any earlier proposed pin and leave the destination untouched until review. Repeat with missing cache files and a different shop. Check lost focus, disconnect, held input, changed trust, older receipts, edited copies, interrupted writes and offline recovery.

With the channel and virtual controller helpers, the native shop check verifies a pending game, windowed links and acknowledgement, full-screen controller navigation and separate update consent. It runs offline with injected sources and a synthetic library. It also checks the dedicated Developer Log and the return to Settings. Repeat on each primary target and review the prompts on a physical display and controller before claiming hardware coverage.

### Disposable updates

The full check uses native Git and the channel helper on synthetic repositories under the test checkout. It checks that ordinary player defaults stay off, verifies the exact old and new revisions, preserves local edits and tests recovery after interruption. It never uses your project as an update target. See [how to rerun the checkout tests](updates.md).

## Hosted checks

The [workflow](../.github/workflows/readiness.yml) runs with read-only contents, no persisted checkout credentials and actions pinned to full revisions. It verifies the target, Python, Node, Electron and native helpers separately. The [routing rules](../vendor/contract/readiness/v1/routing.py) select quick checks on routine changes, inexpensive checks for prose and a full run for a requested milestone. Private routine pushes use Linux x64. Public routine pushes use all four primary targets. Public high-risk pull requests and a weekly regression on the canonical public default branch use the full matrix. A fork has no access to another repository's credentials. Superseded runs cancel by ref.

| Target | Standard hosted image | Limit of the evidence |
| --- | --- | --- |
| `linux-x64` | `ubuntu-22.04` | Virtual X11 display |
| `linux-arm64` | `ubuntu-22.04-arm` | Virtual X11 display |
| `windows-x64` | `windows-2025` | Server desktop |
| `windows-arm64` | `windows-11-arm` | Virtual desktop |

Use [standard runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) only. Verify NTFS with named streams for the actual working directories on Windows. The hosted runner can relocate the tested commit into a new verified NTFS scratch folder. A missing suitable volume blocks these checks. Xvfb cannot demonstrate Wayland, physical graphics, gamepad pairing or audio output.

Each full desktop produces one fixed synthetic pilot. A full matrix hands off only the validated 644-byte fixtures. Four recipients each check all four files, then exercise the actual save implementation against disposable data. This covers sixteen routes, including each host importing its own export. The Linux x64 return fixture can complete the round trip on a Mac. Physical media needs separate testing.

An unrelated desktop failure still allows the transfer checks to run. A missing or changed pilot fails the transfer check. Neither matrix can mask the other’s failures. A focused retry keeps the pilot local to that job. Each upload contains only a validated JSON report or a single exact fixture and expires after two days. Never run code from a downloaded artifact.

### Interpreting a Windows pass

In separate checks on Windows Server 2025 x64 and Windows 11 ARM64, the library and play sessions both exited within their individual limits. Read the two exit times and the combined result from the same job. The combined time includes setup and both sessions, so it can exceed 90 seconds. Neither result covers a physical controller, battery transitions or an interactive Windows 11 x64 session.

The final observation identifies the affected check. Read its earlier stage messages for the specific failure. `SETUP-04` covers the individual console sessions and their combined check. A failure while viewing photos in `channels-console` can occur even when the update helper and the combined check both pass. Preserve that failure and check the [Gallery behavior by hand](agent-console-development.md#check-a-windows-report-by-hand) when possible.

In the virtual controller session, Player 2 presses a button after the game has switched to one player. The test observes the input, the player hint and the release before following the shortcut to Change Order. If input and shutdown both fail, look for the original failure and a separate controller shutdown message. A partial final message is an error only if it remains incomplete when the helper closes its output. No input reaches the game once shutdown begins.

A targeted run exercises one desktop. Before reviewing a candidate, repeat the full matrix on a single revision and check all four transfer recipients. Keep the earlier failures visible with their original images and test schedules.

### Diagnosing a failed check

For `settings-layout` on X11, check the virtual screen size. Electron can shrink a window that exactly fills a 1920 × 1080 display to 1919 × 1079. Reproduce the hosted desktop with `xvfb-run -a -s '-screen 0 2560x1440x24 -nolisten tcp'` before the verification command. Settings still has to render at both 850 × 480 and 1920 × 1080.

The pinned input check names the selection being verified. `input-unavailable` means the server refused or could not serve a request. Check for a temporary interruption before retrying. For `input-integrity`, compare the approved source, size and digest before proceeding. Never bypass a pin.

The Windows full suite uses the same `tests/*.test.cjs` selection as `npm test` with two workers and an extra progress reporter. The original 15-minute limit applies. On either Windows CPU the image test verifies a real NTFS junction. The corresponding Mac framework alias case runs on POSIX filesystems.

Failures show the last desktop stage and, where available, the check’s line number. Use the exact tested revision. A unit group number is the one-based index in the sorted list of `tests/*.test.cjs` files. An application group uses all `.cjs` paths under `src`, sorted with forward slashes. This keeps untrusted error messages and absolute paths out of the shared log.

The game check covers the cartridge’s developer log, a synthetic source log and its compiled fallback before the lifecycle and video tests. It waits for each reader to close before starting another. A reader failure in the Signal Bench job can therefore be independent of Pulse or controller state. Look for `Source log` or `Compiled log` and the `reader-` category. A guard or navigation timeout keeps its existing five or thirty second limit. A detached guard, preload failure or renderer exit still fails the check. Inspect only private local diagnostics for more detail.

For a Gallery failure, check the stage before assigning a cause to the helper. `gallery-index` identifies a stalled scan. `gallery-count` identifies missing or skipped files. A worker error, stalled thumbnails and an incomplete photo have distinct outcomes. The initial six screenshots and the page after saving a filtered copy must match the actual thumbnail sources in order. Each page allows ten seconds without forward progress, with a hard limit of twenty seconds. Only a completed scan or a higher thumbnail count renews that wait. `gallery-frame` means the rendered grid did not match.

For a filter failure, look for the `filter-` category. `selection` or `input` means the game photo, effect or control mode changed. `worker` indicates a reported photo error. The selected preview and the rest of the thumbnail strip have separate ten-second limits (`preview` and `strip`). `frame` checks the displayed image sources, all eight thumbnails, effect name, controller or keyboard hint and enabled Save a Copy action. Decoding the images is also required. The console session still has its original 90-second limit.

For a Windows failure, distinguish a stalled flight from a countdown mismatch or a lost game view. The controller check waits for real movement past one second and verifies saved time and replay samples on suspension. Shutdown progress separates launching the test game, the power prompt, the request, closing and verified teardown. A power read failure distinguishes a timeout, an OS launch error, a signal, another exit, output overflow, error output and a malformed reply. A valid “no battery” or unknown supply reply is supported. Keep actual readings, child output and paths private.

For an extracted archive, `preview-console` identifies the 90-second console run. `preview-badge` identifies the separate 30-second check that a command cannot change a badge in the temporary profile. `preview-receipt` means the output or the profile cleanup needs review. Windows uses [Electron’s console attachment setting](https://www.electronjs.org/docs/latest/api/environment-variables#electron_no_attach_console-windows) and private temporary files to collect output from each process. The files close and disappear before the temporary folder is removed. Keep the sandbox and deadlines unchanged when investigating a failure.

For a local rerun of a specific unit test, find its group below and give that path to `node --test`. Recheck the full suite before accepting a correction.

```sh
git ls-files -- 'tests/*.test.cjs'
git ls-files -- 'src/*.cjs'
```

The hosted Ubuntu 24.04 x64 sandbox launch failed. [Ubuntu restricts unprivileged namespaces](https://discourse.ubuntu.com/t/ubuntu-24-04-lts-noble-numbat-release-notes/39890) on some developer builds. Keep all normal OS and renderer protections. Run the full desktop probes on 22.04. Linux transfer recipients still run on matching `ubuntu-24.04` and `ubuntu-24.04-arm` hosts. A working transfer does not establish desktop support on that image.

## Select and inspect a run

Check [account usage](https://github.com/settings/billing/usage), [budgets](https://github.com/settings/billing/budgets) and current rates before any private run. Use an enforced zero overage limit. Allow for job rounding and concurrent work. The plan and summary allow four and three minutes. Quick allows twelve minutes per target. Full allows thirty-five plus six per target. There are no automatic retries or paid fallbacks.

[Manual dispatch](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) requires the workflow on the default branch. Before that, a reviewed change on the canonical private `codex/teleos-3-readiness` branch can end its commit subject with `[CI quick]`, `[CI full]` or `[CI full windows-arm64]`. Other primary targets work in the same position. This selector is inactive on public repositories and pull requests. No default branch change is needed for a private pilot.

```sh
repo=someone-in-texas/TeleOS-Universal
reviewed_sha=$(git rev-parse HEAD)
# Only after the workflow is on the default branch, on an authorized ref
gh workflow run readiness.yml --repo "$repo" --ref "$ref" -f mode=full -f target=all
gh run list --repo "$repo" --commit "$reviewed_sha" --json databaseId,event,headSha,status,conclusion
gh run watch "$run_id" --repo "$repo" --exit-status
gh run view "$run_id" --repo "$repo" --json event,headSha,conclusion,jobs
gh run download "$run_id" --repo "$repo" --name checks-linux-x64 --dir "$empty_folder"
```

Choose the numeric run ID for the exact event and commit. Supply a fresh empty destination. Verify **every** job and review failures even when another job succeeded. Diagnose before retrying. For a transient runner issue retry only the affected job with `gh run rerun "$run_id" --repo "$repo" --job "$job_id"`. For a code fix rerun on the new revision. Preserve the previous result. To roll back a workflow, cancel the specific run if authorized and review a new revert commit. Avoid resets or force pushes.

Use a trusted Platform checkout to validate the downloaded file with `python3 teleos.py results FILE --target linux-x64 --revision SHA`. Review individual observations against the tested source and the [candidate criteria](targets.md#candidate-verification) before recording them. A successful run alone cannot promote a build.

## Player setup and recovery

The full desktop run checks the tracked source paths, reviewed notices, local links, player guide and zero contributor default. It runs `npm ci --ignore-scripts` in a disposable checkout, then `npm run console:smoke` without optional helpers. Comet Run must launch, resume and shut down with temporary storage and no persistent player library. A separate run checks the relocated application. The update exercise uses disposable Git copies and tests consent, conflicts, a failed signature, a slow process and recovery after terminating a test installer on each side of selection.

The test keys and images belong to disposable fixtures. No production signing identity or binary installer is offered. An install observation requires the full matching desktop run, the named interruption and consent tests and the repository checks together. Review the observed paths, external destinations, redistribution permissions and each result independently before accepting it in Platform.
