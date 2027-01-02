# Offline resource builds

Use Python 3.9+ with the standard library from this checkout, even before npm setup. Substitute `py -3` for `python3` on Windows. Use a fresh output name for each stage.

```sh
python3 -I tools/resources.py validate
python3 -I tools/resources.py list --profile fork
python3 -I tools/resources.py stage --profile fork --out sample
python3 -I tools/resources.py stage --profile minimal --compare out/sample/manifest.json --out pad-only
```

[Platform](https://github.com/someone-in-texas/TeleOS-Platform) owns [schema 1](../vendor/contract/profile.schema.json) and the single implementation. The [lock](../contract.lock.json) records its exact commit and every file digest. Standalone builds use only reviewed local files. Verified vendor code is imported after checking the lock. Never modify a vendored file or execute resource code to prepare a bundle.

The default is the [official selection](../vendor/contract/profiles/official.json). It uses the [committed Mac export](../reference/mac/bundle/) in this checkout. Use `--profile fork` to stage the small Signal Bench fixture for development. Use `--profile official --root mac=PATH` to check a separate clean export of the same public tree with LICENSE and NOTICE. The CLI validates every approved file before writing. Never point an external root into a checkout, personal library, draft, cache or previous output. Staging does not install games, grant trust to a catalog or establish device support.

For your own selection copy [fork.json](../vendor/contract/profiles/fork.json) outside vendor to an ignored name such as `demo.local.json`. Pass `--profile demo.local.json --root studio=PATH` for a complete replacement using a named clean export. Declare every input, ID, version, checksum and notice. Remove unwanted entries including unused notices. A game folder under Cartridges and a profile under Controllers are independent choices. The primary reference for release restrictions is the Platform bundle guide at the locked revision. Keep the MIT license and media and catalog notices with covered content. Review the terms for each platform and fork.

For an intentional refresh, review the new Platform contract commit and diff first. Export only its tracked contract/ tree into vendor/, regenerate SHA-256 entries and the exact revision, and review the lock and sources together. Verify with `python3 -I tools/resources.py validate --verify-source PATH_TO_PLATFORM`. Run the clean offline stage, tampering tests and official comparison before committing. Never copy uncommitted files or local configuration.

## Preview a fork on Home

You can try the shelf with only the Keys controller profile and no games. Home starts on **Add Game**. The hidden check adds, plays and removes a temporary test game.

```sh
npm run build -- all --profile minimal
npm run console:smoke -- --profile minimal
npm run console -- --profile minimal
```

For your own fork, start with a new `demo.local.json` at the checkout root. Copy [fork.json](../vendor/contract/profiles/fork.json) there and edit the copy. Select zero or more offline games and controller profiles. To use more than one export, give each a distinct root name. Keep the required notices. The following example uses a root named `studio` for resources under `.local/inputs/studio`. Omit the `--root` pair if you kept only the built-in `fixtures` inputs.

```sh
python3 -I tools/resources.py list --profile demo.local.json --root studio=.local/inputs/studio
npm run build -- all --profile demo.local.json --root studio=.local/inputs/studio
npm run console:smoke -- --profile demo.local.json --root studio=.local/inputs/studio
npm run console -- --profile demo.local.json --root studio=.local/inputs/studio
```

Review the list, source files, checksums and permissions before opening a game. Each command reads the complete selection again. The build stages the declared bytes and notices in `out/`. The hidden check uses temporary storage to inspect the shelf, selected game data, Add Game and All Games. It leaves your games unplayed and prints a separate `TELEOS_PROFILE` result. A game that requires a newer TeleOS version cannot open on this host.

The interactive console stores each fork's library under `.local/profile-<manifest SHA-256>/console-v1`. Changing the selection or a file digest starts a separate library. Rebuilding the earlier selection returns to its library. Keep these folders if you want to revisit test data. Even a fork that selects the standard starter uses separate storage.

Use `--profile` only in a development checkout. Profiles keep their diagnostic presentation unless you add `--theme`. Leave out `--bundle`, `--orbit`, snapshots, account access and native helpers. The included shop must match the reviewed Gallery selection. Use Discover for a custom shop. These previews cannot be used for a portable package, release or native desktop report. To create an individual game, follow the [authoring guide](authoring.md) instead.

## Try Comet Run and the Home theme

A new checkout includes Comet Run, two controller profiles, the Game Gallery catalog and [Home artwork and audio](#home-artwork-and-audio). You can play Comet Run offline once the runtime is installed. The other games are listings. Use Discover to choose games individually. No second repository or game download is needed for the first launch.

```sh
python3 -I tools/official.py --list
python3 -I tools/official.py --check
npm run console:smoke
npm run console
```

The [helper](../tools/official.py) checks the 70 pinned inputs against [one public Mac commit](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa). The builder verifies that historical input before selecting the independent [Comet Run starter](../reference/comet-starter.json) and the [1.2.12 catalog](../reference/gallery-v1.json), its [source history](../reference/gallery-v1/TeleOS-Source-Moves.xml) with its [credits](../reference/gallery-v1/NOTICE). It keeps the verified theme and fallback images. The other games, their save data and the Orbit test shop stay outside the build.

For an independent comparison, `python3 -I tools/official.py --download` can fetch the original 70 files (about 17.7 MiB) over HTTPS from `raw.githubusercontent.com` into a separate verified stage. Only use this optional command after reviewing the source. `--check` verifies any existing `out/official` too. Preserve a different existing selection and use a clean checkout for comparison. Ordinary launches read the included files even if a separate stage exists.

## Repeat a build

The [builder](../tools/payload.py) derives the output name from the selected source files, resources and notices on every run. For a new build it creates each folder once in a private staging directory. It checks the resource selection against the bundle plan and verifies every file, including `build.json` and `NOTICES.txt`, before moving the directory into place.

For a repeat build it applies the same checks to the existing directory. A match avoids writing a second copy. Extra entries, changes and links stop the build and leave the existing directory in place. Review the difference before choosing a fresh checkout.

## Check the distribution notices

Every application payload has a `NOTICES.txt` beside `build.json`. In a standalone preview look under `resources/`. The [index builder](../tools/notice_index.py) checks the selected application paths, every package, the notice references, the media pins and the separate Gallery notice. An unaccounted file, missing notice or changed resource stops packaging. For a file-by-file audit, compare the hashes in `build.json` and the resource manifest with the trusted inputs. For the outer runtime also compare the complete [preview inventory](previews.md).

Before sharing a build, review the actual files and how they will be used.

- Preserve the [MIT copyright and license](../LICENSE) for Universal and the adapted Mac software, the [project notice](../NOTICE) and all upstream notices. Keep Electron's `LICENSE` and `LICENSES.chromium.html` with the runtime. Review any additional native library, codec and hardware requirements on every target.
- Check the pinned [Mac media notice](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/NOTICE) and [production credits](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/ART.md) for the supplied game, logos, audio, artwork and examples. Keep those materials in the reviewed context. Check separately before extracting or reusing individual assets.
- Review the [Gallery notice](../reference/gallery-v1/NOTICE) and each listed creator's credits. Check the permissions for the bundled preview images independently of the listings and downloads. Never assume that a free listing or a successful install authorizes redistribution of a game, mapping, screenshot or soundtrack.
- For commercial use, read the [Mac project's guidance](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/COMMERCIAL-USE.md) and check the scope of each third-party license for the proposed product, territory and delivery method. Name your own brand and support contact. Avoid implying endorsement or using another party's marks without permission. Remove or replace material with unresolved rights before distributing anything.

The generated index identifies the inputs for review. Human review and release authorization are still required.

## Build with a reviewed cartridge

The default uses Comet Run. Use `--bundle bench` for [Signal Bench](agent-console-development.md). A pre-existing `out/bench` must match the approved fixture. The legacy `--bundle official` selects a reviewed `out/official` stage when present and the included game otherwise. Other labels select verified exports in `out/`. The [catalog compiler](../tools/cartridges.py) accepts only the two approved manifest digests. For other selections use a [checkout profile](#preview-a-fork-on-home).

```sh
npm run build -- all
npm run build -- all --bundle bench
```

For manual preparation from a local reference, use a clean export of commit `fc3e814f16f52e65c06a2c87944fab8f150630aa` from the public [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa) repository. Export only LICENSE, NOTICE, Cartridges, Controllers and Shops/Game Gallery. The full archive includes personal directory placeholders and is rejected. Use a dedicated clean directory, for example `.local/inputs/mac`, after verifying the public pin and applicable notices. Never point this at a running console.

```sh
# Set PUBLIC_MAC to an independently verified public reference. Use a fresh directory.
mkdir -p .local/inputs
mkdir .local/inputs/mac && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE Cartridges Controllers "Shops/Game Gallery" | tar -x -C .local/inputs/mac
python3 -I tools/resources.py stage --profile official --root mac=.local/inputs/mac --out official
npm run build -- all --bundle official
```

The staged baseline retains the original Comet Run 4.0.1 input for comparison. In the official build [the packager](../tools/comet.py) verifies the archive and each file of [Comet Run 5.1.0](https://github.com/someone-in-texas/Comet-Run-for-TeleOS/tree/bdea7440bc73122929ba80ed659dadbc21ddc281) and puts it under `Starter/CometRun`. Keep the two notices with the game. The [game repository](https://github.com/someone-in-texas/Comet-Run-for-TeleOS) owns the release index and assets. Use its deterministic packaging instructions to reproduce the offline resource. The build runs no game scripts.

First setup installs one copy into MyCartridges. A newer compatible release can replace the fallback for that install. Subsequent updates use the game’s version policy. A console update preserves an existing 5.0.0 starter. Only the exact reviewed runtime keeps its built-in save identity. A README edit leaves the version unchanged. Set `TELEOS_OFFLINE=1` to skip the setup check. Smoke tests use only the included version. Fork profiles and Signal Bench skip starter setup entirely.

## Home artwork and audio

The [Platform selection](../vendor/contract/home.json) pins the Twilight sky, controller mark, Night Window loop, six cues and original notices to the public Mac revision. The builder verifies the [included files](../reference/mac/home/) and places them in `presentation/`. Standard builds use these files with the starter and the official bundle. No download or existing installation is required for this step. Keep the [media notice](../reference/mac/home/NOTICE) and review rights before distribution.

```sh
npm run console:smoke
npm run console:smoke -- --plain
npm run console:smoke -- --profile minimal --theme
```

`--plain` omits Home media for a diagnostic build. A missing or altered source file stops a standard build with instructions for this fallback. Keep a damaged checkout intact and compare with a clean copy. Older `--theme` commands use the included copy. An earlier `.local/inputs/home` export stays untouched. Neither flag changes the cartridge manifest, player preferences or library selection.

## Optional offline shop example

For local shop and library testing, the same public revision has an independent [Orbit Arcade example](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Shops/Orbit%20Arcade). Review the same media terms before use. Full verification stages the [unchanged test copy](../tests/fixtures/orbit/) offline in the disposable checkout. It verifies the pinned source and any existing staged copy before using it. For an independent comparison, use a separate clean export from the verified public reference.

```sh
mkdir -p .local/inputs
mkdir .local/inputs/orbit && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE "Shops/Orbit Arcade" | tar -x -C .local/inputs/orbit
npm run build -- all --orbit
```

`--orbit` checks the [sixteen locked files](../reference/mac/orbit.json), including LICENSE and NOTICE. It stages the original shop, Orbit Relay and Orbit Pad in a separate `orbit/` directory. This option is independent of `--bundle` and `--theme`. It does not change the production selection, install a package or run any of the example code during a build.

## Local cartridge validation

```sh
npm run cartridge:check -- vendor/contract/fixtures/Bench
npm run cartridge:check -- vendor/contract/fixtures/Bench/cartridge.xml
```

The [project reader](../src/packages/project.cjs) examines one selected project. It reports the schema, ID, players, version, declared network and timing modes, log, any minimum version, file count, bytes and a SHA-256 snapshot identity. A valid declaration can describe an online game or require a future host. This command grants no approval. It executes no project scripts, reads no existing library, follows no repository links and never changes the selected folder. Invalid input returns 64. A game or controller can put spaces, line breaks and tabs around its numeric `minimumTeleOSVersion`. Other whitespace and byte order marks inside that field are rejected.

Keep public runtime files together under the declared site root. A root of `.` includes visible web assets under the project itself. Keep private material out of both the site and any declared developer log mount. The reader includes recognized web code, data, fonts, media and shader files, plus the manifest, declared cover and an available log source. It skips hidden entries, dependency folders, reserved library names and some sensitive filenames. It also includes BMP, TIFF, HEIC, HEIF, Ogg audio and video, AIFF, MIDI, MPEG, MOV and M4V files. Keep personal photos, recordings, project notes and other private files outside the selected root. These exclusions cannot identify every private file. If more files enter an existing snapshot after an update, review the changed selection before launching it. A recognized format still needs decoder support.

The development reader limits a snapshot to 256 MiB, 128 MiB per asset, 4,096 directory entries and 64 path components. It checks ordinary files and directories only. Avoid links, ambiguous case or Unicode spellings and URL punctuation in names. Moving the folder or changing modification times preserves its identity. The hash covers sorted relative names and exact bytes. Tests in [project.test.cjs](../tests/project.test.cjs) cover scope, links, folder selection, relocation and changed contents.

## Offline shop validation

Supply a folder or the exact `TeleOS-Shop.xml` file. The first two commands work from a fresh checkout. `--gallery` checks the current shipped manifest, declaration and media. `--example` requires the Orbit export. `--reference-gallery` checks only the historical Mac catalog in the separately staged official bundle.

```sh
npm run shop:check -- vendor/contract/fixtures
npm run shop:check -- --gallery
npm run shop:check -- --example
npm run shop:check -- --reference-gallery
```

The command lists local package metadata, counts distinct sources and marks every repository **Unchecked**. It opens no desktop app, runs no package code and makes no network requests. Exit 0 indicates a valid offline selection. Exit 64 indicates invalid arguments, format or resources. The shortcuts also check the files read against the pinned hashes. Validation does not check every game asset, confer trust or approve installation.

The [local reader](../src/packages/shop.cjs) checks declared local packages, player details, cover precedence, preview captions and shop art. It allows up to 16 MiB of local package manifests per catalog. For portability the CLI uses direct files with a single link and file names safe on all targets, capped at 240 UTF-8 bytes per component, 128 MiB per entry or log and 512 MiB of reads per run. It may reject a larger selection accepted on Mac. Shop names, collection names, listing text and captions count grapheme clusters and allow up to four UTF-8 bytes per permitted character across the field. The same rule applies to saved shop names and wishlist titles. The separate package and controller readers can still reject longer text.

On Apple Silicon, a comparison using the pinned Mac CartridgeKit agreed on all 1,589 generated variations of a repository listing. The 610 accepted inputs agreed on name, shop ID, version, membership digest and ordered source keys. The unchanged Signal Shop, Orbit Arcade and Game Gallery catalogs also agreed on these fields. These results cover an offline sample only.

The [catalog reader](../src/packages/catalog.cjs) validates the format, stable source membership, access declarations and repeated listings before reading media. A repository declaration, website, numeric identity or pin never grants network access. As in the pinned Mac reader, an entirely empty shop is valid, but each declared collection must have members. See [the shop tests](../tests/shop-catalog.test.cjs).

The [shop music reader](../src/packages/music.cjs) accepts 12 MiB or less of mono or stereo audio at 8–96 kHz, up to 180 seconds. It checks [PCM WAV structure](https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/WAVE.html), walks [MPEG Layer III frame headers](https://teslabs.com/openplayer/docs/docs/specs/mp3_structure2.pdf) and skips a bounded [ID3 header](https://id3.org/id3v2.4.0-structure). The supported subset excludes free bitrate frames, changing channel counts, extensible WAV and unusual trailing metadata. Duration includes complete compressed frames before any decoder trimming. Playback of reviewed tracks requires a separate decoder check.

### Move a listed game

When a game moves to another GitHub repository or folder, keep its ID and change **every** placement to the same destination. Give the catalog a new version. Include the new numeric identity and the reviewed destination commit in `TeleOS-Shop.xml`. Leave the manifest at format 1. Put this separate `TeleOS-Source-Moves.xml` beside it in the **same commit**.

```xml
<sourceMoves format="1" shop="studio.shop">
  <move id="studio.stars" kind="cartridge">
    <from url="https://github.com/studio/old" owner="11" repository="31" subdirectory="Games/Stars"/>
    <to url="https://github.com/studio/stars" owner="11" repository="32"/>
    <reason>Stars moved to a separate repository.</reason>
  </move>
</sourceMoves>
```

Here the new game is at the repository root. Omit `subdirectory` for a root. Use the actual numeric GitHub owner and repository IDs at each end. Write a single declaration per move, even when several shelves include the game. Keep the chain in order and append later moves so a player can skip releases. A short plain-text explanation is optional.

Validate the entire shop, then test a refresh from the old release in an isolated library. A declaration asks players to review a change. It grants no trust or installation rights. Older consoles can still parse the catalog, though they may need an upgrade to leave the previous source. Preserve subscriptions and caches. A local folder has no verified GitHub revision and cannot authorize a move.

See [TeleOS Source Moves 1](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/docs/SOURCE-MOVES.md) for identity checks, limits, forward history, controller eligibility and recovery.

### Compare the Mac validators

On a development Mac with the macOS SDK, set `PUBLIC_MAC` to an independent Git copy of the [public Mac reference](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa). Use a new ignored directory. The committed snapshot is the only reference input.

```sh
mkdir -p .local/inputs
mkdir .local/inputs/validators && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE Sources/CartridgeKit Sources/TeleOS/TeleOSApp.swift Shops Controllers | tar -xf - -C .local/inputs/validators
node tests/mac-validation.cjs
```

The [comparison](../tests/mac-validation.cjs) checks shop summaries, controller names, decoded buttons and axes, host buttons and exit codes. The [test compiler](../tests/mac-readers.cjs) verifies all 79 paths and digests before compiling CartridgeKit and the two offline methods from TeleOSApp in a private temporary directory. It never runs the app or a device diagnostic. No executable, source export or media is added to Universal's payload. The validators read local packages and treat remote sources as unchecked.

With Orbit Arcade and the official selection already staged as described above, run `node tests/mac-validation.cjs --bundled` to compare the two Universal shortcuts as well. On Apple Silicon the expanded run agreed on 11 shop summaries, 38 controller samples and 40 invalid selections. These include the [offline report parser's](controllers.md#input-report-checks) handling of Unicode whitespace and signed hexadecimal pairs. Both readers accept a shop without collections and reject a named collection without members.

### Compare personal controller profiles

Run `node tests/mac-profiles.cjs` with the same source export. The [profile comparison](../tests/mac-profiles.cjs) covers 2,151 controller declarations. The readers accepted 1,027 and rejected 1,124 on Apple Silicon. It also compares 4,187 synthetic report cases and 2,314 remapping samples, including all signed stick permutations, mixed byte orders, dead zones and reserved buttons. No hardware is required.

The Mac reader accepts a sign after a hexadecimal prefix. Universal now reads these values and counts accented names in user-perceived characters. Keep authored numbers simple, such as `-128` or `0x7f`. Names must fit 240 UTF-8 bytes and device labels and matching rules must fit 480 bytes. A game-facing identifier, including any device prefix, must fit 160 UTF-16 code units.

The [recorded checks](../reference/mac/README.md#run-the-recorded-mac-comparisons) replay this comparison and the shop catalog cases below on every test host.

For a fork, `node --test tests/resources.test.cjs` also checks the [bundle reader](../tools/catalog.py). In this set, 1,019 profiles passed staging with the same fields and XML digest as personal imports. The other eight valid imports had extra spaces in attribute values. Remove that padding before bundling. A bundle can contain up to 256 controller matches in total. Repeated rules conflict even when a name uses two equivalent spellings of an accent.

### Compare shop catalogs

With the same source export, run `node tests/mac-shops.cjs`. This [offline comparison](../tests/mac-shops.cjs) gives each reader identical shop XML. No shop is contacted and no package is downloaded. Both readers accepted 254 catalogs with matching fields and rejected the other 255 on Apple Silicon. The checks cover the 256 KiB limit, 4,096 XML nodes, 32 collections, 512 placements, 128 sources, eight screenshots, numeric identities, access pages and repeated entries.

Canonically equivalent accents can describe the same entry on multiple shelves. Discover groups equivalent spellings of a genre and shows the first spelling. A curated shelf replaces an automatic one only when their titles match without case and list the same items in the same order. File reads use the exact spelling of the first declaration of each path. The manifest digest still covers the original bytes, including any repeated declarations.

For developer log previews, run `node tests/mac-excerpts.cjs` with that export. The [comparison](../tests/mac-excerpts.cjs) compiles the pinned private Swift extractor in a test entry point. Both readers process 102 synthetic HTML documents offline, including accents, emoji, hidden elements, format characters and excerpts near the 4,000-character and 16,000-byte limits. Universal reads static text only. The comparison does not cover every malformed document or replace testing the installed game's own log. The regular test suite checks the [recorded results](../reference/mac/checks.json) on every host.

### Compare cartridge manifests

With the same export, run `node tests/mac-cartridges.cjs`. The [comparison](../tests/mac-cartridges.cjs) reads temporary manifests, pages and logs. It checks defaults, paths, the entry digest, player limits, network declarations, selectors, scheduling and version requirements. On Apple Silicon the readers agreed on all 167 test cases. They returned matching fields for 83 games, including literal percent signs in local file and folder names, and rejected the same 84 invalid packages.

The local reader checks installed games against their original manifest bytes. It trims attributes before resolving paths and comparing IDs. A game still reserves its ID during installation review when its manifest contains CDATA or a decorated label.

Local game paths are literal filenames. For example, an entry named `%20.html` uses `entry="%20.html"` in the manifest and `/%2520.html` in a browser URL. A space in a filename uses `%20` in a URL. The renderer decodes the path once and looks up the exact name in the reviewed files. Avoid encoded separators, dots, control bytes and URL delimiters. Shop paths and public package exports still exclude percent signs. Use plain filenames for distribution.

In titles, developer names, genres, descriptions and controls the reader takes text in document order. Nested tags and their attributes have no effect on the console. As on Mac, XML comments inside these fields count toward the visible text. CDATA keeps literal text. Descriptions and controls can span lines. The reader counts extended grapheme clusters as Swift does. An accented letter and a joined family emoji each count as one character. To bound long combining sequences, the UTF-8 budget is 32 times the character limit in bytes. Standalone formatting controls are rejected.

Only direct children of the cartridge root can declare behavior. Nested or attributed minimum versions invalidate the package, even inside an otherwise ignored extension. A minimum version, repository or update policy can include CDATA but must still consist entirely of valid text. A numeric update policy also requires a plain numeric game version. The reader never interprets markup in a title as a runtime or grants network access based on it.

Use plain text and standard XML escapes for distribution. Shop and release declarations still require exact paths, known fields and plain text. They limit each input selector to 1,024 UTF-8 bytes. In an installed game the selectors share the 8 MiB manifest budget. The Mac comparison includes a selector that fills the remaining space and another that exceeds it by one byte. The desktop test uses two 4,097-byte selectors to mount the controller action and disable a window-only button during full screen. A declaration of HTTPS access always needs a separate player decision.

### Compare play history and the library

With the same source export, run `node tests/mac-history.cjs` on a Mac. The [comparison](../tests/mac-history.cjs) sends nine synthetic sessions through Universal and a [Swift test harness](../tests/HistoryCheck.swift) using the pinned Mac play clock. It checks day boundaries in six time zones, both daylight-saving transitions in Chicago, a half-hour change on Lord Howe Island, a repeated checkpoint, a clock correction and a renamed game removed from the shelf. All dates are read back in UTC.

The comparison covers eight library orders, 70 six-week grids, 210 summaries and 22 duration labels. The inputs include tied durations, unknown dates and numeric titles. This exercises calculations independently from the window focus and keyboard tests. It opens no existing library, saves or preferences.

Run `node tests/mac-unread.cjs` with that same export to [compare unread badges](../tests/mac-unread.cjs). Ten editions of a synthetic cartridge and seven last-played dates or states give 700 pairs of revisions, each with 11 decisions. The test covers a leap day, manual marks, repeated reads, rolling back a game and changes to entry pages at the 2 MiB limit. The [Swift harness](../tests/UnreadCheck.swift) keeps badge preferences in memory. The [offline suite](../tests/recorded.test.cjs) compares the Universal results with the recorded decisions.

### Compare wheel navigation

With the validator export above, also export the [pinned Mac window source](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/TeleOS/ConsoleWindow.swift#L297-L316) to a fresh folder.

```sh
mkdir .local/inputs/wheel && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE Sources/TeleOS/ConsoleWindow.swift | tar -xf - -C .local/inputs/wheel
node tests/mac-wheel.cjs
```

The [wheel comparison](../tests/mac-wheel.cjs) checks the complete source digest before compiling the unchanged selection method with synthetic events. It compares 968 events each on Home, in Gallery and in Discover. It includes diagonal ties, direction changes and inertial scrolling. Check a real mouse and trackpad separately on every desktop.

### Compare keyboard shortcuts

With the same window export, run `node tests/mac-menu-keys.cjs`. The [menu key comparison](../tests/mac-menu-keys.cjs) checks 104 characters on Home and in five panels. It keeps one physical key position and changes the character supplied by the layout. Both host modifier conventions must choose the same action as the Mac character switch. This covers routing after text translation. Test actual keyboard layouts on each desktop as well.

Run `node tests/mac-shortcuts.cjs` with the same export. The [shortcut comparison](../tests/mac-shortcuts.cjs) checks the six Mac defaults and 10,944 individual assignments. It compares the message, resulting label and command owner for each logical chord. A combining accent exposed a difference in the printable character check. Both implementations now accept that single character and still require a single UTF-16 unit after conversion to lowercase.

The comparison uses in-memory bindings. Test text composition, remapped keyboard layouts and actual menu commands on the target desktop. Universal ignores composition events while recording, including Delete and Escape.

### Compare Home input priority

Export the pinned Home files into a separate empty folder on the same development Mac. Use the validation sources prepared above.

```sh
mkdir .local/inputs/navigation && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE Sources/TeleOS/Home/Navigation.swift Sources/TeleOS/Home/Console.swift | tar -xf - -C .local/inputs/navigation
node tests/mac-priority.cjs
```

The [priority comparison](../tests/mac-priority.cjs) verifies both file digests before compiling the Mac timing rule and the reset from the play state observer. It compares 2,800 synthetic navigation decisions across player numbers, promotion, focus changes, seat changes, canceled launches, suspension and closing a game. The ordinary test suite uses the recorded outcomes and needs no Swift tools or controllers.

With the same Home files and the [wheel export](#compare-wheel-navigation), run `node tests/mac-focus.cjs`. The [focus comparison](../tests/mac-focus.cjs) uses the Mac tool order, selection observer, availability rule, Tab key and navigation methods. It starts on each cover, Add Game, each shortcut and All Games, then compares focus and the selected cover after each of two moves. The 6,776 paths include pointer jumps, keyboard and controller handoffs, and the display button that only a desktop can select. The test uses synthetic inputs and never opens the Mac app.

The same check compares 228 single presses. Each starting position gets Details and Close using both input methods. Select on a controller also exercises the display button with each card selected. The Swift harness records the request before a dialog opens. Universal uses a synthetic suspended game so a Close request reaches confirmation. The check compares the card, shortcut and requested action without closing a real game.

### Compare cartridge requests

With the same source export, run `node tests/mac-assets.cjs` on a Mac. The [request check](../tests/mac-assets.cjs) runs the pinned Swift cartridge and asset readers on a temporary game. Universal serves the same bytes from a memory snapshot. It compares bodies, status, content headers, HTML policy, range handling and rejected requests. A thrown Swift error maps to an empty 403 or 404 response. The first Apple Silicon run covered 152 requests, including empty files, GET, HEAD, single decoding, overflow, leading zeros and invalid origins.

Universal has a fixed [media type table](../src/runtime/assets.cjs). The Mac also uses the system type registry, which can vary with installed software. Files without an extension keep the binary fallback. The test accepts common WAVE aliases on Mac and requires `audio/wav` for Chromium. The host adds frame and worker restrictions. Matching a MIME type alone cannot guarantee that a codec is present.

### Local shop records

The [subscription reader](../src/packages/subscription.cjs) binds a local shop to its selected folder. It keeps the accepted XML and a history of package sources, kinds, IDs and pins. The personal registration file can hold 24 subscriptions and up to 16 MiB. The checksum detects accidental changes. It grants no trust. A copy of the included Gallery in another folder is a separate shop.

Each review starts a fresh [project worker](../src/runtime/shop-project.cjs). It rereads every required local package and media reference. It uses the same [catalog presentation code](../src/runtime/shop-view.cjs) as public shops without loading the public update services.

At install time the host compares the reviewed catalog and media contents again, including references outside the package folder. A review of a linked game also checks the contents and directory entries in the scanned runtime. On reopen the shop can use the approved XML during an edit to the original file. An edited version-policy catalog needs a higher version. A commit-policy catalog can offer a changed manifest. A local project cannot prove a published release or verify a changed repository pin. Those cases require independent evidence.

The [local library](../src/runtime/local-shops.cjs) stages each operation in memory, rechecks the exact files when approved and commits a private registration before publishing to Home. The optional Orbit Arcade sample occupies no subscription slot. A damaged record disables changes. Removing a subscription retires its unused media without touching project files or installed software.

### Local package digests

The [tree reader](../src/packages/tree.cjs) streams local package files in blocks up to 1 MiB. It hashes normalized names, entry types, byte counts, empty directories and contents in the order used by Mac [LocalShopInstall](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit/LocalShopInstall.swift). The limits are 30,000 entries, 512 MiB per file and 2 GiB per tree. Stricter runtime, manifest and portable name limits still apply. Dot files are omitted from sources and disallowed in staging. Keep private files outside the package. A platform's hidden-file flags alone cannot guarantee exclusion.

The Swift library and the JavaScript reader agreed on both unchanged fixture packages, both Orbit packages and 170 generated trees on Apple Silicon. The synthetic cases included decomposed Unicode, non-Latin names, empty files and folders, dot files and files spanning multiple blocks. This comparison covers tree digests only.

The [copy service](../src/packages/install.cjs) writes each visible file with exclusive creation and rereads the result. Before linking the manifest into place it compares exact directory membership, file identities and the digest of each copied file in the source and staged trees. A new child or a same-size edit can leave timestamps unchanged. This check takes additional time proportional to the package size. Keep the folders idle during review and publication. The host cannot lock out other processes. Canceling leaves a changed file or a different folder alone. An interruption can leave an inactive directory on disk.

## Preview checks

For reviewed offline catalogs the host limits shop artwork to 4 MiB per image, at most 4096 pixels on each side and 8,294,400 pixels total per image. The budget across distinct catalog assets is 80 million pixels and 32 MiB including music. The host preflights [PNG chunks](https://www.w3.org/TR/png-3/), [JPEG frame and scan headers](https://www.w3.org/Graphics/JPEG/itu-t81.pdf) and [WebP containers](https://developers.google.com/speed/webp/docs/riff_container), including [VP8](https://www.rfc-editor.org/rfc/rfc6386#section-9.1) and [lossless dimensions](https://developers.google.com/speed/webp/docs/webp_lossless_bitstream_specification). Local cartridge covers have their own 5 MiB limit. These checks require pinned input bytes and cannot verify arbitrary compressed streams. The native console smoke test decodes all staged game and shop images in Chromium and compares the resulting dimensions. The [optional listing checks](updates.md#listing-previews) use a separate cache for public preview media.
