# Optional controller service

Controller work targets the [Mac 2.1.0 input model](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources). The helper is optional. Ordinary builds, tests and keyboard play require no native toolchain or controller permission.

For a private standalone check, [include one selected helper](previews.md#include-a-controller-build). Virtual and hardware modes use separate builds. Starting a standalone preview without `--gamepads` leaves physical controllers off.

## Native development test

Use the [native target procedure](targets.md) on Windows and Linux x64 and ARM64, and optionally either Mac CPU. Use the appropriate native C compiler and build tools, CMake 3.22 or later and a local filesystem with sufficient space for the extracted SDL sources. This build expects a Visual Studio generator and installed Windows SDK on Windows, or a native C toolchain with Make on Linux and Mac. On Linux check the distribution’s [SDL build dependencies](https://wiki.libsdl.org/SDL3/README-linux). Never change device permissions to pass a check.

1. Get [SDL3-3.4.22.tar.gz](https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22.tar.gz) from the [SDL release](https://github.com/libsdl-org/SDL/releases/tag/release-3.4.22). Keep the unopened archive under `.local/cache/`. Compare the release digest with [the lock](../reference/sdl.json).
2. Run `python3 -I tools/pads.py virtual` in Universal. Use `py -3` on Windows. This verifies and extracts the pinned archive into a fresh build directory. CMake progress goes to standard error. Save the 64-character build ID from standard output.
3. Run `node tools/check-pads.cjs BUILD_ID` with that ID. The test verifies the target, helper sources, build mode, binary and license. It uses only the bytes from the selected build, copied to a new temporary directory. Use only IDs returned by your own reviewed build. A hash identifies bytes and does not certify who built them.
4. With the development dependencies installed, run `npm run console:smoke -- --virtual-controllers BUILD_ID TARGET`. Replace TARGET with the matching [target ID](targets.md). Add `--snapshot` for private previews or `--bundle official --theme` for the reviewed [Mac resources](resources.md).

The test binary uses SDL’s [virtual joystick driver](https://wiki.libsdl.org/SDL3/SDL_AttachVirtualJoystick). The build makes two marked changes in a temporary source copy. It restricts the joystick registry to that driver and turns off SDL’s dynamic API for the test. This prevents replacement with an ordinary SDL driver list. The original archive stays intact. The test covers malformed commands, five controllers, all sixteen SDL button bits, both sticks, both triggers, unavailable battery data, dual motor feedback, expiry, disconnect and reconnect with a new handle. It neither enumerates nor operates real controllers.

The console check imports an 11-byte HID mapping, starts the virtual USB reader and sends mixed-endian reports to the button tester and an unchanged game. It checks both calibrated triggers, the dead zone, the diagonal hat, reserved Home, a return to the same game and disconnection. Physical input stays disabled.

With both reviewed Switch profiles in the bundle, this same check sends synthetic controls through two native readers into the unmodified game. It checks the name, sticks, buttons, charge level, absence of a motor and removal. Look for `"switchReaders":2` in the console result.

In a separate simulation with output support, the check covers the one-bar warning and charging transition, then swaps players while a light readback is outstanding. From Player 2 it requests the current light pattern and puts that endpoint to sleep. A sleep reply keeps the player connected until actual removal. Look for `"switchProfiles":true` in the result. A fork without those profiles skips this part and reports false.

**Set Player Light** and **Disconnect Controller** require a verified output link. The current Switch links use simulated devices. Manual light requests work even if automatic restoration is off. A changed connection retires both controls. Personal mappings and ordinary SDL aliases do not gain Switch commands.

It also verifies five SDL arrivals, a switch-layout player's promotion, the visible tester, canceled and completed hold gestures, a waiting replacement, a new fourth-seat connection, game launch, an excluded player's hint and Home transition, resume and motor revocation. The renderer reads output through the unchanged cartridge API. A controller's game effects stop on suspension, page change, exclusion, disconnection and closure.

## Device build and limits

`python3 -I tools/pads.py devices` builds a separate helper with the OS backends and no virtual controls in its pipe interface. Building it never runs it. The ordinary controller service uses SDL’s gamepad abstraction. Automatic HID joystick drivers and libusb integration are disabled. A separate USB report reader requires [another explicit selection](#usb-input). No Bluetooth pairing, custom writes, sleep commands, LED control, automatic installation, global hooks or radio changes are included. Devices reported through an OS API may have incomplete mappings or limited output. Check each device on each OS. A gamepad category or button layout does not establish vendor-specific hardware identity.

To opt in to real devices on a development desktop, use `npm run console -- --controllers BUILD_ID` with the **devices** build ID. This allows the helper to access connected gamepads, including ordinary SDL rumble. Check OS permission prompts yourself. The console remains usable with a keyboard if the service exits. Only the console supports this option. A hidden check rejects device mode. Interactive launches reject test mode. Omit the option to keep controller access off.

On Linux, SDL can discover controllers through udev. If the system has the library but no `/run/udev` directory, Universal asks the live helpers to watch for devices without udev. The gamepad service and the optional USB and Switch readers each use their own SDL setting. The settings last only for those processes. Normal device permissions still apply. If a pad is missing, compare [the controller list](#list-controller-identities) before and after connecting it, then check whether the desktop grants your account access.

Use the D-pad or left stick to move. A selects, B goes back, X opens details and Y closes a suspended game. The Switch layout places A on the right and B at the bottom. Home or Menu plus View returns to Home. The SDL guide and miscellaneous share button positions are reserved. Their availability and labels depend on the OS mapping. Check capture behavior on your controller. In **Controllers → Change Order**, press X to become Player 1 or select a controller and its destination to swap or leave a gap. If someone joins or leaves while you’re choosing a seat, select the controller again. In **Test Buttons & Sticks**, hold B for 1.1 seconds to finish. In **Settings → Controllers**, **Menu haptics** controls menu feedback independently of game vibration. **Restore lights on connect** is on by default and shows player numbers on supported controllers. You can still set a player light from that player’s row on Home.

On Home, moving the pointer reserves navigation for 400 ms. A click or key reserves it for 900 ms. Player 1 has priority for two seconds after a navigation input. Other players can take over sooner if the first seat is empty or use X in Change Order. Moving between panels or swapping seats keeps the original deadline. Returning from play, canceling a launch or closing a suspended game clears it.

If Player 2 sees the **Switch to Player 1** hint, let Player 1 finish navigating. Press Home on the second controller after the two-second priority period and while the hint is still visible. Opening Controllers keeps the original four-second hint on screen. Change Order opens on Player 2. Press X to take the first seat. When the hint appears in a Developer Log, the same Home shortcut closes the log and opens Change Order at the requesting player’s seat.

Once the hint fades, that seat can see it again seven seconds after it first appeared. Moving the pointer or pressing a key during the remaining three seconds keeps this cooldown.

On the **Controllers** screen, each connected player's row shows the seat's light pattern, the controller name, a Rumble label on supported devices and any available charge reading. A pad that reports bars shows its actual level, such as **1/4 · Charging**. A percentage appears only when the pad reports one. One orange bar or a discharging percentage of 10 or lower means critical. Charging appears in green. **Settings → Controllers → Controller Types** shows the driver, version and origin of each mapping. A window icon marks actions that need a keyboard or mouse in windowed mode. Open a HID profile for its vendor and product IDs, report number, size and Capture mapping.

The shoulder buttons change shops on the selector, jump between shelves in Discover and cycle photos on a listing. Navigation haptics follow visible changes. An arrow held at the edge of a list stays quiet. Each acting controller gets at most one pulse per 75 ms. Ticks, covers, selections and returns use 13, 18, 24 and 21 ms respectively. A matching built-in Pro profile uses shorter, lighter pulses even on its SDL fallback. This adjustment gives no extra motor capabilities to games.

Both builds place a manifest, native executable and the original SDL [zlib license](https://github.com/libsdl-org/SDL/blob/release-3.4.22/LICENSE.txt) under ignored `out/pads-BUILD_ID/`. Keep that notice with any binary. These development artifacts have no installer or automatic update path. Source changes require rebuilding. Review dependency updates and all target results before changing the lock.

The host sends up to 256 ordered profile aliases over an anonymous pipe at startup. The helper compares vendor rules with SDL’s joystick name and category rules with its gamepad name. Bundled rules take priority, then personal rules. Within a group an exact vendor match wins over a category. SDL and Apple can use different names for the same controller. An unmatched controller retains its ordinary SDL mapping. Restart the console to replace the service’s profile list.

Only a match number, positional values, power indicators, process-local connection numbers and capability or output status come back. The game sees the matched standard profile label, the matching alias for a fallback device, or a generic name. A match never authorizes direct device output. When SDL supplies a path the helper keeps a small reconnect cache in process memory. A missing or changed path loses that preference. Numeric input and output fields are bounded and malformed records close the service. The controller process receives an isolated home and no SDL settings from the shell. The game has no service command channel.

The [shutdown routine](../src/input/shutdown.cjs) stops input and motor effects. It tracks original connections, including waiting controllers, and counts only actual removals. With the current SDL service all connected devices need manual attention. [Simulated backend tests](../tests/shutdown.test.cjs) exercise sleep, a connection-specific disconnect fallback after four seconds and a six-second deadline. Neither a recognized label nor a personal mapping authorizes those commands.

## Paired controllers

With the ordinary devices build running, **Find Controllers** or **Join** waits up to 25 seconds for a controller to wake. Stop the search with **Stop searching**. Leaving the panel, switching to controller input, losing focus or changing display mode ends the search. Use **Settings → Controllers → Bluetooth Settings** to pair a new device. This opens the system panel only when selected in a normal window. On Linux the launcher checks fixed locations for GNOME Settings, KDE System Settings or Blueman. Open your desktop settings manually if the panel is unavailable.

For development, a second, optional [native helper](../native/bluetooth.c) adds **Paired Controllers** listing and, where supported, connection controls. It is off by default. Build it with the local C toolchain and select the printed ID alongside the SDL devices build ID. The second command enables real controller access. Use only with permission to operate the devices on that desktop.

```sh
python3 -I tools/bluetooth.py
npm run console -- --controllers DEVICE_ID --bluetooth BLUETOOTH_ID
```

| Desktop | Service and limits |
| --- | --- |
| Windows | [Classic device enumeration](https://learn.microsoft.com/en-us/windows/win32/api/bluetoothapis/nf-bluetoothapis-bluetoothfindfirstdevice) uses cached authenticated devices, without radio inquiry. Manage connections through [Bluetooth Settings](https://learn.microsoft.com/en-us/windows/apps/develop/launch/launch-settings). |
| Linux | Requires libsystemd.so.0 with the sd-bus property APIs and permission to access [BlueZ Device1](https://bluez.readthedocs.io/en/latest/device-api/) on the system bus. Select a paired gamepad to request Connect or Disconnect. |
| Mac development | Uses [IOBluetoothDevice](https://developer.apple.com/documentation/iobluetooth/iobluetoothdevice) to check and change paired connections. Find Controllers also asks GameController for wireless discovery. macOS may require Bluetooth permission. Use Bluetooth Settings if the development host is denied. |

The list is limited to 32 paired Classic joysticks or gamepads. A missing class, a low-energy-only device or a composite keyboard may be absent. A Bluetooth connection alone does not ensure SDL input. Select **Refresh** after using system settings. TeleOS never removes a pairing or changes the radio. It stops issuing commands when the panel loses access. A request already sent to the OS can still complete.

The [host adapter](../src/host/bluetooth.cjs) keeps identifiers in memory and on its private pipe. It sends sanitized display names and temporary button IDs only to Home. Each refresh retires the old IDs. TeleOS disables photo capture here. A player label requires a connection-specific match. The ordinary SDL helper cannot provide that match yet. A shared name alone never identifies a player or authorizes a change.

Run `node --test tests/paired.test.cjs tests/bluetooth.test.cjs`. On a POSIX development host, `python3 -I tests/bluez.py` exercises the C reader and change checks against a simulated bus. The hidden console test uses synthetic devices and a stand-in settings action. It rejects the hardware option. On a dedicated test desktop check OS authorization, hotplug, idle reconnection after 16 minutes, error recovery, discovery cancellation and settings handoff separately. No native Bluetooth behavior is certified.

## Bluetooth report checks

The [Switch decoder](../src/input/switch.cjs) compares all 170 bytes of the Bluetooth descriptor by digest and requires the reviewed bundled profile, USB vendor and product IDs, product name and gamepad usage. A matching SDL alias alone cannot open it. The [synthetic reports](../tests/switch.test.cjs) cover the 12-byte simple and 49-byte full formats, battery bands, subcommand replies and separate factory and user calibration for each Pro stick. Addresses and serial numbers are unnecessary.

The play smoke test sends generated reports through the host input service into the unchanged bridge. A game that declares `horipad-native` receives the five-axis layout only for the verified HORIPAD connection. The hat is first, its neutral value is 9/7, and button positions 12 through 15 stay neutral. The layout survives suspension. A lookalike label stays standard. The tester uses the regular directional positions. Charge bands stay in the console and never become invented percentages.

The [output encoder](../src/input/switch-output.cjs) builds fixed packets in memory for those same test endpoints. It permits four steady player masks, status and sleep requests. Pro also has two fixed calibration reads and a 100-level amplitude table for the low and high motor bands. HORIPAD has no motor channel. The [packet tests](../tests/switch-output.test.cjs) check both bands together, including all 10,000 pairs of advertised levels and the silent code.

The Pro table uses fixed fractional powers of two. In a comparison with the pinned Mac reader on Apple Silicon, direct exponentiation in Node 22.12.0 changed the last bit of 21 levels. At 15 of the 98 boundaries between adjacent nonzero levels, it chose a different motor code. Scaling 32 fixed values by whole powers of two preserves the same 100 advertised levels on Node 22.12.0 and 24.24.0. This comparison uses packet bytes only.

The [connection tests](../tests/switch-link.test.cjs) use a monotonic test clock. They check delayed calibration and player lights, Pro light readback for the current seat, sleep before pending light changes and a 25 ms motor refresh. A reply acknowledging sleep still requires device removal. Each endpoint has its own counter, preferences and deadlines. A late refresh after expiry sends silence.

The play check gives a simulated Pro its own connection-bound actuator. Through the page API it checks the 160 Hz and 320 Hz bands, plays one pair of advertised levels, checks a second pair at rounding boundaries, then declines an effect while it is active. The game loses the actuator and its stale handle cannot drive a replacement controller. An OS alias keeps the system capabilities.

These protocol checks do not access Bluetooth, request permissions, change pairing or operate a controller.

## Switch input

For an experimental direct input check, use a controller you have permission to access, already paired through your system settings. [Prepare the reviewed profiles](resources.md) and build the [device helper](#device-build-and-limits). In the matching development checkout, substitute the printed **devices** ID.

```sh
npm run console -- --bundle official --controllers BUILD_ID --switch-input
```

This selects the bundled Switch Pro Controller and Wireless HORIPAD mappings for one session. It can run alongside a separately selected USB profile. See **Settings → Controllers → Controller Types** for the selected mappings. Open **Test Buttons & Sticks** to check each controller. Keep a keyboard handy. To return to ordinary SDL handling, quit and omit `--switch-input` at the next start.

If your system cannot supply the exact identity and layout, or access is denied, keep the current permissions. An ordinary OS alias stays available until the first matching direct input arrives. The direct connection replaces a matching alias and can show battery bars when full reports arrive. It may lose features provided by the OS driver, including rumble. Removing a direct connection allows the matching OS input to return after 350 ms. Check for duplicate players on systems that use different device names. Real hardware still needs testing on each target.

The optional [report reader](../native/pads/reports.c) also has an input-only mode for the two bundled profiles. It enumerates one fixed vendor and product per process and requires a gamepad on the [SDL Bluetooth bus](https://wiki.libsdl.org/SDL3/SDL_hid_bus_type). It checks the exact product name, usage, transport and IDs again [on the open handle](https://wiki.libsdl.org/SDL3/SDL_hid_get_device_info). All 170 [descriptor bytes](https://wiki.libsdl.org/SDL3/SDL_hid_get_report_descriptor) must match. The reader accepts only simple and full input reports. It drops subcommand replies and clears the timer and unused motion bytes before sending controls to the host.

SDL groups Bluetooth Classic and Low Energy. This mode cannot authorize direct output. It never sends commands to a controller. The virtual helper checks both identities, altered layouts, wrong bus and usage, mixed protocols, reconnects and report sizes. Only the virtual build accepts simulated device events.

## List controller identities

When writing a personal mapping, you can ask for a one-time list of controllers on your development desktop. Use your own equipment, check any OS prompts yourself and keep the output local. Device names may contain personal details.

```sh
python3 -I tools/pads.py devices
npm run controller:list -- DEVICES_BUILD_ID
```

Replace `DEVICES_BUILD_ID` with the full digest printed by the first command. The [listing tool](../tools/controller-list.cjs) checks the local build and runs its own copy in a temporary folder. It does not launch the console. SDL and the OS may probe hardware during discovery. The [helper](../native/pads/identities.c) requests names and properties only. It never starts the input loop or requests vibration, pairing or reports. It leaves out the path and serial number fields.

* For a gamepad, use an exact `<match>` from the first list. The vendor rule uses the [joystick name](https://wiki.libsdl.org/SDL3/SDL_GetJoystickNameForID) and the category rule uses the [gamepad name](https://wiki.libsdl.org/SDL3/SDL_GetGamepadNameForID). Prefer a distinctive name. A generic category can match several controllers. Check the spelling on every host you support.
* For a [USB profile](#usb-input), use the `<device>` line from the [HID list](https://wiki.libsdl.org/SDL3/SDL_hid_enumerate). A controller can appear in both lists. Its identity does not tell you the report layout. Use the manufacturer's documentation to map the report.
* SDL [groups Bluetooth transports](https://wiki.libsdl.org/SDL3/SDL_hid_bus_type). Confirm Classic or Low Energy separately. A Bluetooth hint or an incomplete identity cannot be pasted as a device element. The listing does not enable another reader.

Each list shows at most 32 entries. An empty list can also mean the OS withheld access. If you already know the mapping, skip discovery. The [offline validator](#input-report-checks) needs no hardware. The virtual test in `tools/check-pads.cjs` uses synthetic names, a USB gamepad, a Bluetooth joystick and an excluded keyboard.

## Personal profiles

In a normal window, open **Settings → Controllers → Import Controller…** with a keyboard or mouse. Choose a local Controller.xml, up to 64 KiB. On Mac the [file picker](https://www.electronjs.org/docs/latest/api/dialog#dialogshowopendialogwindow-options) also accepts the containing folder. Review the name, version and ID before selecting Import. A bad mapping can interfere with input. Use Cancel to leave the library alone.

Only the checked XML is copied to a new folder under `.local/console-v1/MyControllers/`. The reviewed file and current catalog are checked again before writing. No companions, program, Git metadata or repository downloads are included. Links, existing destinations, reserved names and conflicting profiles are rejected. The destination volume must support hard links for the final no-replacement write. The console keeps its own marker in this directory. Leave that file intact.

Refresh reads visible immediate folders in name order and shows skipped profiles. The development catalog bounds the scan to 128 profile folders and 1024 total directory entries, with up to 256 match rules including bundled mappings. The active helper uses the mappings from startup. Restart the console after changes. OS input profiles can remap buttons and axes. The ordinary SDL service uses only the aliases and layout for an HID mapping.

The console smoke check uses a simulated selection. It verifies default cancellation, controller interruption, the saved file, details, refresh, rejected duplicate and visible skipped-profile result. Native file pickers and file manager handoff still need interactive checks on each desktop.

## USB input

The optional USB reader is experimental. It still needs tests with physical controllers on every target. For ordinary play leave it off. To try your own USB controller, first install or bundle a trusted HID profile, close the console and inspect its `Controller.xml`. Confirm its device identity, inputs and match rules. Run the following only on the matching development desktop with permission to access that controller.

```sh
npm run controller:check -- "PATH_TO_CONTROLLER_XML"
npm run console -- --controllers BUILD_ID --usb-profile SHA256
```

Substitute the full **devices** build ID and the USB profile SHA-256 from the validator. This choice lasts for one launch. Only a matching installed XML can enable the reader. A change to the file requires another review. Keep the keyboard available. If the OS denies access, leave permissions alone. Stop the console and omit `--usb-profile` to revert to normal gamepad handling.

The [reader](../native/pads/reports.c) runs in a separate process with one input filter. It uses [controller-only enumeration](https://wiki.libsdl.org/SDL3/SDL_HINT_HIDAPI_ENUMERATE_ONLY_CONTROLLERS), [nonzero vendor and product IDs](https://wiki.libsdl.org/SDL3/SDL_hid_enumerate), USB transport, exact product text and gamepad or joystick usage. It checks again [after opening](https://wiki.libsdl.org/SDL3/SDL_hid_get_device_info). It has no command to send output to a device. An OS driver may still require device access permissions to open a handle.

The [descriptor check](../native/pads/report_filter.c) implements a restricted subset of [USB HID 1.11](https://www.usb.org/sites/default/files/hid1_11.pdf), sections 6.2.2 and 8. A supported [descriptor](https://wiki.libsdl.org/SDL3/SDL_hid_get_report_descriptor) has at most 4096 bytes and one joystick or gamepad application. The filter rejects keyboard and mouse applications, multiple applications, long items and unfamiliar input usages. The selected [input report](https://wiki.libsdl.org/SDL3/SDL_hid_read_timeout) must match a fixed 1–512 byte layout, including the leading ID byte when present. Platforms without usage, product text, bus information or a compatible descriptor keep ordinary OS input.

Raw samples go from the reader to the host on a private pipe. The game receives only mapped controls. OS fallback aliases for the selected profile wait 350 ms. The first matching direct report replaces a duplicate fallback, preserving unrelated seats. Reconnected fallbacks require neutral controls and receive new output handles. Correct duplicate detection depends on matching OS aliases. Names can differ across drivers. No profile grants a native motor or direct output capability.

The virtual helper runs the same descriptor and packet checks on synthetic reports. `node tools/check-pads.cjs BUILD_ID` with the **virtual** build exercises both processes, late arrival, removal, malformed inputs, minimum and maximum report sizes and reader exit while attached. Run `node --test tests/usb.test.cjs tests/sources.test.cjs` for selection, connection identity, stream limits and fallback checks.

## Input report checks

Validate a personal profile by folder or by its exact `Controller.xml` path. For a raw HID mapping, an optional hexadecimal sample also exercises the decoder. Both commands work from a fresh checkout, without Electron, SDL, a physical device or a library.

```sh
npm run controller:check -- vendor/contract/fixtures/Keys
npm run controller:check -- vendor/contract/fixtures/Pad --report "01 07 08 ff"
```

The sample sets the first button, moves the first axis fully positive and reports both Home and Capture. The validator returns 0 for success and 64 for invalid arguments, profile data or input. It never applies a mapping.

Use two hexadecimal digits per byte. Unicode whitespace, including a line separator or NEXT LINE, can separate pairs. A byte order mark is rejected. For compatibility with the [Mac 2.1.0 offline validator](resources.md#compare-the-mac-validators), the CLI also accepts a plus sign followed by a single hex digit or the pair `-0`. For example, `+1 +7 +8 ff` decodes like `01 07 08 ff`. A negative nonzero value or a misplaced sign gives status 64. This syntax applies only to `--report`. Devices supply bytes directly. Numeric report values can print with different decimal formatting. For a supported USB profile Universal adds its SHA-256 for the optional reader.

[The report reader](../src/input/reports.cjs) consumes the checked data model from Controller.xml. It validates byte and bit coverage, hat positions, axis formats and calibration, trigger ranges, signed axis permutations and implicit mappings. Report ID and size must match exactly. Home and Capture remain host-only. This is an input decoder with no device or output access.

Run `node --test tests/reports.test.cjs` for the portable vectors. In a separate Apple Silicon comparison, the pinned Mac CartridgeKit and Universal decoded 20,000 generated reports across the Test Pad, mixed-width, signed and unsigned endian, and calibrated axis cases. A second pass applied the Keys button and axis mapping to each result. All 880,000 values agreed within 0.0000001, including exact agreement on zero versus active. This exercises synthetic inputs.

The [manifest reader](../src/input/manifest.cjs) accepts a bounded subset of XML 1.0. It supports UTF-8, comments, predefined and numeric character references, and the optional package source, minimum version, update policy and shop listing. It rejects namespaces, DTDs, CDATA and processing instructions. XML structure is limited to 16 levels, 4096 elements and comments, and 32 attributes per element. Unknown fields fail validation. String limits count Unicode code points and may be stricter than Mac for combined characters.

Run `node --test tests/manifest.test.cjs tests/xml.test.cjs tests/identity.test.cjs`. A local comparison against the pinned CartridgeKit used Arcade Stick, Cloud Pad, Orbit Pad, Keys, Test Pad and three generated profiles. Both readers made the same 4,208 admission decisions across these examples and attribute mutations. The 627 accepted inputs also matched on ID, name, version, gamepad ID and driver. Separately, 18,000 generated version pairs and 6,000 repository samples agreed on parsing, ordering or canonical form. These finite checks leave additional inputs and native device behavior to verify.

## Shop confirmation checks

The [input policy](../src/input/consent.cjs) binds a proposed decision to one live connection. It starts on Cancel. The issuing controller needs an isolated confirm press to begin, a visible prompt for at least 220 ms, neutral controls, Right, another release and a fresh isolated confirm. Start cannot confirm. Details restore Cancel. Back or Home cancels from either player. Any key press also cancels, even a key with no shortcut. Releasing a key alone leaves the prompt open. Disconnect, desktop takeover, a context change or lost authorization invalidates the decision, including during preparation. A final synchronous authorization check consumes the result once.

Run `node --test tests/hub.test.cjs tests/home.test.cjs` for timing, ownership, display and revocation. With the official bundle and both local helper builds, run the combined offline check below. Use the virtual SDL build ID and the [channel helper ID](updates.md#shop-markers).

```sh
npm run console:smoke -- --bundle official --virtual-controllers VIRTUAL_ID --channels CHANNEL_ID TARGET
```

The [console check](../src/checks/package-pad.cjs) drives Home with simulated SDL controllers. It covers a held button, another player, source pages, combined inputs, disconnection after staging, a new connection, a profile import and a trusted game in the full-screen layout. A synthetic GitHub service supplies the catalog and packages. The check writes a real directory marker in a disposable library. Local sample installs still require desktop review in a normal window.

## Compare controller behavior with Mac

On a Mac, use the committed [validation sources](resources.md#compare-the-mac-validators) and run `node tests/mac-input.cjs`. The [comparison](../tests/mac-input.cjs) compiles a [Swift harness](../tests/InputCheck.swift) and feeds the same synthetic positions to the two implementations. It never opens a device.

The first run found an extra movement at the 0.46 stick threshold. The nearest single-precision input represents a slightly larger number in JavaScript. Universal now compares stick, trigger and button thresholds at the precision of the Mac controller state. The samples in game frames keep their original precision. The comparison checks 3,010 reports across both layouts, including simultaneous buttons, repeat timing and cancellation. It also covers 300 seat operations and all 64 combinations of four connected positions and four player counts.

Run `node tests/mac-switch.cjs` with the same sources to [compare Switch reports](../tests/mac-switch.cjs) with [Mac](../tests/SwitchCheck.swift). Both profiles receive 1,801 synthetic reports apiece. The comparison covers every button bit, hat positions, exact stick values, factory and user calibration, malformed input and 1,411 output decisions per profile. These include the light masks, command counter, status requests, fixed calibration reads, sleep and 1,399 rumble effects. The test compares all 100 advertised levels and samples the 98 boundaries between adjacent nonzero steps, including the nearest representable number on either side. The check compares the bytes in memory, including refusal to generate Pro commands for the HORIPAD. Physical effects still need separate verification.

## Evidence

Both SDL 3.4.22 helper modes compiled on Apple Silicon macOS, in a Debian ARM64 virtual machine and in a Debian x64 user space under CPU translation. The virtual helpers ran on all three. The driver tables were checked separately.

In separate Linux guests we ran the devices helper against software gamepads created inside the guest kernel. With udev active, Signal Bench showed four simultaneous button presses, an empty second seat on disconnect and a new press in that seat after reconnect. Home suspended the game and Resume continued it. The ARM64 guest also admitted a waiting fifth controller without acting on its held button. A fresh press registered after release. Change Order promoted Player 4 to Player 1.

In both Linux guests, a simulated USB gamepad sent reports through the kernel to the devices helper. We used the [example USB profile](../vendor/contract/fixtures/Pad/Controller.xml). Signal Bench cleared the seat on disconnect and showed a new press after reconnect. Capture saved a screenshot and Home suspended the game. In a separate check, the first valid report replaced a matching system controller without moving Player 2. When the system controller returned, a held button had to be released before it could act again.

Both guest architectures also used simulated force feedback with the devices helper. The virtual devices received all ten expected pairs of motor strengths. The host requested a stop for each effect. Nine reached zero and one device had already disconnected. The old connection could not vibrate its replacement. This checks software messages only.

An experimental cross-build with CMake 4.5.1 and Zig's C compiler produced Windows x64 and ARM64 binaries in both modes. Each virtual joystick table referenced only the virtual driver. The Windows x64 Node 24.24.0 executable started the virtual helper under Wine 10 on translated Linux. A synchronous pipe returned the ready line, attachment, two state reports and removal. The full helper check encountered a translation fault. This setup cannot verify Windows driver behavior, installation, or controller support.

Repeat the checks on all [native targets](targets.md) and report the OS, CPU, controller, transport and driver. Physical input, latency, battery, Bluetooth, sleep and rumble need hardware checks.
