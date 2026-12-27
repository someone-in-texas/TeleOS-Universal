# Mac reference pins

Universal's [console history](../../src/console/guide.cjs) summarizes the 20 published Mac build entries in [PanelScreen.swift](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/TeleOS/Home/PanelScreen.swift#L235-L290). Keep the historical version and build pairs scoped to that edition. The running Universal build uses its own verified app manifest.

[Resources/Bridge.js](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Resources/Bridge.js) is the exact public TeleOS for Mac 2.1.0 source at `fc3e814f16f52e65c06a2c87944fab8f150630aa`. Copyright 2026 someone-in-texas. The [MIT license](../../LICENSE) is identical to the one in that commit. No media or game assets are included here.

[The builder](../../tools/bridge.py) checks SHA-256 before adapting the document-start script for Electron. Keep this copy byte-identical. Refresh only after reviewing the Platform baseline, diffing the game API and repeating the isolated native and simulation tests. The bridge source is host code. It is never served through the game's asset map. Unavailable rumble has no actuator, device handle or output channel.

[Gallery identity and hashes](gallery.json) come from the same commit's [GameGallery.swift](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit/GameGallery.swift). The manifest digest, ordered listing art digest and each theme digest bind the included catalog to the reviewed public [Gallery revision](https://github.com/someone-in-texas/TeleOS-Game-Gallery/tree/b787ae33de420c4ab0c47ee071278cb2bbbc7076). A shop name, an ID, a local copy or a logo alone confers no identity. The [Platform Home selection](../../vendor/contract/home.json) pins the [included artwork, audio and notices](home/) to this public Mac revision. The [local example](orbit.json) remains optional. See the [resource guide](../../docs/resources.md) for required notices.

## Run the recorded Mac comparisons

Run `node --test tests/recorded.test.cjs` in the Universal checkout on any target with a supported Node version. This is part of `npm test`. The standalone test needs no Swift installation, Mac source, desktop, package download or network access.

[checks.json](checks.json) records SHA-256 digests from the pinned Swift readers. The [test helper](../../tests/recorded.cjs) compares the ordered synthetic inputs and each group of results. It sorts dictionary keys, preserves array order and counts the rows. The cartridge check hashes the original input bytes to cover invalid UTF-8 and large files. The release check uses the generated XML text. The asset check compares shared headers and bodies, accepts the documented Mac WAVE aliases and checks Universal’s additional document policy separately.

A successful replay means the sampled results match a previous Mac run. It does not run the Mac host or establish timing, hardware or native platform support. To investigate a difference, [prepare the pinned validation sources](../../docs/resources.md#compare-the-mac-validators) on a Mac and run the relevant comparison directly.

```sh
node tests/mac-input.cjs
node tests/mac-profiles.cjs
node tests/mac-switch.cjs
node tests/mac-power.cjs
node tests/mac-shortcuts.cjs
node tests/mac-history.cjs
node tests/mac-library.cjs
node tests/mac-unread.cjs
node tests/mac-identity.cjs
node tests/mac-releases.cjs
node tests/mac-shops.cjs
node tests/mac-excerpts.cjs
node tests/mac-cartridges.cjs
node tests/mac-assets.cjs
```

Two additional comparisons use the [window source export](../../docs/resources.md#compare-wheel-navigation). Both run with synthetic events and no native window.

```sh
node tests/mac-wheel.cjs
node tests/mac-menu-keys.cjs
```

With the separate [Home source export](../../docs/resources.md#compare-home-input-priority), run `node tests/mac-priority.cjs`. The [navigation check](../../tests/mac-priority.cjs) compares which controller inputs get through just before, at and after the desktop and Player 1 deadlines.

The [profile check](../../tests/mac-profiles.cjs) exercises personal controller XML and compares decoded inputs at the bit precision of a Swift `Float`. The [Switch check](../../tests/mac-switch.cjs) compares decoded axes and buttons as well as output bytes. The [power check](../../tests/mac-power.cjs) supplies simulated power sources and controller status bytes. None opens a physical device. The [shortcut check](../../tests/mac-shortcuts.cjs) exercises logical Mac bindings on every target. Check the local keyboard and system shortcuts separately.

The [shop check](../../tests/mac-shops.cjs) compares the parsed fields and revision digests of synthetic repository catalogs. Both readers accept a catalog with no collections and reject a collection without members. Include a nonempty collection when publishing a shop.

The [library check](../../tests/mac-library.cjs) compares the same seven temporary folder layouts with the pinned library reader. It covers direct manifests, hidden and reserved folders, duplicate IDs, path order, entry digests on both sides of 2 MiB and 245 unplayed and recent-game orders. Neither reader starts a game or opens a preference store.

The [Play Stats check](../../tests/mac-history.cjs) changes the test process’s time zone during nine simulated sessions, then restores it. It covers leap day, clock changes, the eight library orders and 70 calendar grids. The offline test uses in-memory games. The live comparison writes those same fixtures in a temporary folder for Swift.

Each command compares individual results against the Swift implementation before checking the recorded digests. For an intentional refresh, review the source and case changes first. Add `--show-reference` to the direct comparison on a Mac to print new digests after both readers agree. Review changes to the inputs, counts, expected behavior and results together. Replace only the reviewed entries and rerun both checks. No command updates the pins automatically.

The [release check](../../tests/mac-releases.cjs) generates 3,834 declarations using the two starter manifests. With the [optional resources](../../docs/resources.md) staged, `node tests/mac-releases.cjs --bundled` also compares the Comet Run and two Orbit package manifests. These three files are checked by hash before the comparison. The offline test uses only the starter fixtures.
