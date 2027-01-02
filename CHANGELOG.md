# TeleOS Universal changes

## TeleOS Universal 3.0.4 · Development preview, build 102

- **TeleOS checks** look for an official GitHub release on eligible Windows and Linux installations. Review a notice on Home or open [System → TeleOS updates](docs/console-updates.md). A check never installs anything.
- **Game and controller checks** start off. Choose **Yes** to check the listed sources, **Not now** to wait until the next upgrade or **No** to stop the invitations. Change either setting in **Settings → Updates → Review updates**. Existing choices are preserved.
- The normal console launch prepares the [channel helper](docs/updates.md#normal-desktop-setup). Without a suitable compiler, the read-only checker can still check approved sources.
- New offline installations include **Game Gallery 1.2.12** and **Comet Run 5.1.0**. Your installed games and saves stay in place. See [update and recovery instructions](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/UPDATE.md) before changing a copy.

## TeleOS Universal 3.0.3 · Development preview, build 100

- **Game Gallery 1.2.8** can recover an earlier Comet Run listing. Keep the subscription, [refresh the shop](docs/console.md#gallery-checks) and choose **Review New Source**. Other verified listings remain available while you decide.
- [Any eligible GitHub shop](docs/resources.md#move-a-listed-game) can declare a move. For a trusted shop and a verified same-owner move, use the controller in full screen. Use a window for an ownership change, an untrusted shop or separate access requirements.
- Approving the listing leaves the installed game alone. [Change Update Source](docs/console.md#review-a-source-change) is a separate decision for eligible shop copies.
- **Settings → Help & About → TeleOS Developer Log** has a dedicated page with short notes, dates where available and more detail for selected changes.

## TeleOS Universal 3.0.2 · Development preview, build 98

- Use Power in full screen. On a controller, press Up from a game cover and A to see the warning. Closing the window or choosing Quit uses the same shutdown sequence.
- In [Play Stats](docs/console.md#play-stats), press A on a date to reach the totals, Left or Right to change periods and Down to browse ranked games.
- Review [older progress](docs/save-data.md#older-games-and-rollback) from cartridges that [declare their sources](docs/save-migration.md). The originals stay in place and changes can be kept in History.
- **Game Gallery 1.2.3** includes four updated listings with save transfer reviews. Open Discover to install an update. Existing games stay in place.
- The [optional game testing guide](docs/agent-game-testing.md) includes a short pass for quick changes, controller navigation and accidental presses. Standalone previews include `GAME-TESTING.md`.

## TeleOS Universal 3.0.1 · Development preview, build 96

- **Comet Run 5.0** brings new scenery to the same 14 courses. The Home cover, controls and six pilot files carry over.
- The first launch puts the latest compatible game in MyCartridges. A verified copy is included for offline setup. Remove it in Game Details and reinstall it from Game Gallery 1.2.2 whenever you like.
- When you open a supported game, a clean first import of older progress now shows a [Save Data](docs/save-data.md#older-games-and-rollback) checkmark, even in full screen. Files that need review still prompt you in a window.
- The console checkout uses the same contributor confirmation as TeleOS for Mac. Each checkout starts with contributor mode off.

## TeleOS Universal · 3.0 development preview

The preview runs from a checkout. The package keeps its development version and reports an independent build number.

- **Comet Run** starts on Home with the Game Gallery 1.2.1 catalog and two controller profiles available offline. [Signal Bench](docs/agent-console-development.md) remains available for contributors.
- **Settings** groups controls by category. Find controller types, profile import, Bluetooth and light preferences under Controllers. The Home shortcut still takes you straight to player order and connection management.
- **Home** opens with the same sky, mark and menu audio as TeleOS for Mac, even offline. No extra theme download is needed. [Compare the diagnostic view](docs/resources.md#home-artwork-and-audio).
- **Large libraries** keep up to 20 covers in view. With a longer library, the All Games tile opens at game 20. The original shortcut remains below the shelf.
- **Save Data** shows installed game sizes, active files, history and screenshots grouped by game. Open it from Settings or a game’s details. Use a mouse or keyboard in a window to back up, import, restore or remove data. [Moving progress safely](docs/save-data.md) explains the confirmation and recovery steps.
- **Universal Saves v1** lets compatible games move progress between editions. The included Comet Run supports six pilots. Older games keep their existing storage. Back up before changing builds. Returning to an older build can hide newer progress.
- **Compatibility Check** opens from About TeleOS Universal. [Try a five-minute test](docs/testing.md) with a temporary game. You decide whether to save or share the report.

The developer build runs from source. [Check desktop coverage and limitations](docs/targets.md#preview-status) before testing. The console’s earlier version history describes the official Mac edition.
