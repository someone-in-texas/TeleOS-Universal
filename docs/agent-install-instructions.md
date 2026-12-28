# Help someone run the Universal preview

Use this guide when a player asks to try TeleOS Universal from source. For a game project, go straight to [authoring](authoring.md). Playing or making a game needs only the selected console and the player's own game folder. Skip Platform, the website, the Game Gallery repository, the other console edition and any contributor setup.

## Choose the right computer

1. Check where the player wants to run the console. Confirm the OS, CPU and graphical desktop on that computer. A remote shell might be on a different machine. If you're in WSL and the player wants the Windows desktop, use native Windows tools on the Windows side. Resolve any ambiguity before installing.
2. For a normal Mac installation, use [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac#how-to-install). Continue here on macOS only for voluntary Universal testing. Windows and Linux on x64 and ARM64 are preview targets. [Check the target notes](targets.md) for current limits. This guide runs a checkout. It installs no system service, shortcut or signed app.
3. Ask which copy they already use. Look at the chosen folder only. Respect its instructions, Git root, branch, origin, pending changes and local files. Never replace an existing checkout, point a fork at another origin, enable contributor settings or move a library. Use a trusted fresh checkout for a separate test. Keep any downloads within the player's request.
4. Confirm a matching native Node.js installation (24 recommended, 22.12 minimum), npm and Python 3.9 or newer. Check `node -p "process.platform + ' ' + process.arch"`, `npm --version` and `python3 --version` (Windows uses `py -3 --version`). Compare with the host architecture. Ask before adding missing tools or changing the system. No developer account, physical controller or GitHub login is needed.

## Try a disposable library first

Run these commands from the root of the Universal checkout. Use a normal desktop user. On a fresh checkout, run the dependency step once. It downloads the locked packages and replaces any existing `node_modules`, so preserve a working installation when testing a different revision.

```sh
npm ci --ignore-scripts
npm run console:smoke
```

If the matching packages are already installed, start with the second command. The first launch needs the pinned Electron download or a verified cache. The check opens a hidden console, exercises the included game and exits. Look for a successful exit and a `TELEOS_CONSOLE` report. A passing check covers this run on this machine. It cannot establish support for other computers.

If the check fails, stop before opening persistent storage. Check the desktop, tool versions, available space, download and architecture first. Keep the sandbox enabled. Never work around a failure by elevating the console, changing security settings or clearing an existing profile.

Comet Run, two controller profiles, the Game Gallery catalog and the Home artwork and sounds are included. Use the default commands. Leave existing preferences, game projects and earlier exports intact. Explain that first launch checks the public Comet Run repository on GitHub anonymously for a compatible release. Use the environment variable `TELEOS_OFFLINE=1` for an offline starter installation. Universal keeps the included copy available and moves eligible games in its own legacy Cartridges folder to MyCartridges for review. It leaves conflicts and linked projects in place. Other games and optional hardware helpers need their own setup. Skip test cartridges during player setup. If someone specifically wants to help develop the console, follow the [contributor guide](agent-console-development.md).

## Play together

With the player ready, run `npm run console`. Use the launcher each time. If a Linux screen reader announces only the window, quit and try `npm run console -- --screen-reader`. Leave desktop settings alone. On a Mac let the player choose whether to continue testing Universal. Open **Comet Run** and start a flight. Press **Ctrl+Enter** (Mac **⌘Return**), select the suspended game and verify that the same flight resumes. Avoid creating a pilot or changing progress without the player’s agreement.

Return Home and use **Power Off TeleOS** to quit. If a game is open, let the player decide whether to close it. Explain how to relaunch and where [local data](console.md#data-and-limits) lives. Keep `.local/console-v1/` and its contents private. Leave existing saves, installed games and unrelated software alone. Report which edition ran, the check result and any remaining problem in plain language.

## Before changing or removing a copy

Universal Saves use the account's data folder and are tied to this library. Moving, recreating or deleting the checkout can break that connection. Offer **Back Up All Saves** and a separate Gallery export first. The save backup can include personal activity dates. Verify the destination and exported files with the player, and preserve the closed library and any game projects. For uninstall, identify the exact copy and ask before deleting it. Never clear a shared data folder, a progress database or another installation as part of cleanup. If a new copy opens with an empty library, keep both copies and review [how to transfer saves](save-data.md) before playing.
