# Development console

From a checkout with the [native dependencies](../README.md), run `npm run console`. The first launch needs the locked Electron archive. The included Signal Bench runs offline. After [preparing the pinned resources](resources.md), use `npm run console -- --bundle official --theme` for Comet Run 4.0.1 and the optional Mac presentation. Each build loads one reviewed offline cartridge. You can use either presentation with either selection.

## Playing

| Intent | Keys |
| --- | --- |
| Move, select, return | Arrow keys, Enter or Space, Escape |
| Open the selected game’s details or log | I or L on Home |
| Library, Controllers, Gallery, Play Stats | G, C, V, S on Home |
| Suspend and return Home | Ctrl+Enter or Ctrl+H |
| Log, Controllers, Discover, Settings, Play Stats | Ctrl+L, Ctrl+K, Ctrl+B, Ctrl+Comma, Ctrl+Y |
| Full screen | F11 on Windows and Linux or ⌃⌘F on Mac |
| Close a suspended game | Backspace on Home, then confirm |
| Check the reviewed bundle | Ctrl+R on Home |
| Power menu | P on bare, windowed Home |

On Mac use ⌘ in place of Ctrl for the ordinary shortcuts. Escape stays with the game. On Home, Right reaches Add Game and Down enters the shortcuts. Down again reaches All Games. Move left and right through shop cards, up and down through shelves and press I to toggle the local wishlist. The catalog is an offline snapshot. Only the staged game can play. Catalog entries never trigger downloads. Power closes TeleOS alone.

In Play Stats use arrows for days and weeks, brackets for months, T for today, Enter to cycle periods and I to change the filter. The calendar uses local days. Time includes a foreground game’s menus and excludes loading, Home, logs, inactive windows and suspension. Time checkpoints run about every 20 seconds and on transitions.

## Data and limits

The interactive console uses a marked `.local/console-v1/` in this checkout and holds a single-writer lock while running. Preferences, local wishes and history use a small state file. Each game has a separate Chromium storage directory keyed by its stable cartridge ID. Reopening an unchanged ID can restore game-owned progress. The suspended document lasts only within a session. Close confirms before discarding it. A reader never inherits game or console storage. No Mac paths are read or migrated.

Preserve this directory when changing development builds. Never commit it, replace a lock, combine profiles, or run two writers against one directory. If the launcher refuses unexpected state, leave the files intact, close any other instance and inspect a private backup before attempting recovery. Smoke runs under `.local/tmp/` have their own marked store that is removed on exit.

The standalone fallback uses a drawn landscape and no Home audio. The optional presentation includes checked files and notices. This is an early host, with no general library importer, remote installations, updater, native controller access, battery integration or platform installer. A listed controller profile describes a bundled mapping. It provides no hardware verification. The development build remains version 0.0.0. Keep the current website and production installation path unchanged.

## Verification

Run the following on each [native target](targets.md) with its actual target ID. The last two require the approved exports.

```sh
npm run console:smoke -- TARGET
npm run storage:smoke -- TARGET
npm run console:smoke -- --bundle official --theme --snapshot TARGET
npm run storage:smoke -- --bundle official TARGET
```

The hidden console test checks the live renderer, Home frame boundary, keyboard and pointer navigation, modal focus, four window shapes, menu state, first launch on Mac, cancellation, background loading, controller requests, statistics, a separate developer log, suspend, resume and confirmation before close or quit. With the official selection the game enters a real flight, writes a checkpoint on suspension and returns to the existing document after Home. The theme check decodes the Home track with Electron output muted. The storage test reopens a synthetic record after a process restart.

Inspect optional previews in a new ignored `.local/preview-*/` directory. Keep them private. The smoke checks never open an external link. They simulate background and display changes in a hidden window. Also verify visible window behavior, high DPI, audio, keyboard layouts, accessibility, sleep, display transitions and controller hardware before making a target claim. No native results transfer across targets.
