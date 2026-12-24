# TeleOS Universal

[Official website · teleos.games](https://teleos.games/)

Turn a Windows or Linux PC into a living-room console. Pick a game, press Home to take a break, then jump back in where you left off. You can also make a game with HTML, CSS and JavaScript and play it on the same console.

[**How to install**](#how-to-install) · [**Make Your First Game**](#make-your-first-game)

**Development preview.** Universal targets Windows and Linux on both x64 and ARM64. These targets still need verification on physical PCs. There is no public installer yet. The steps below run the preview from source with **Signal Bench**, an offline game for trying the controls.

**On a Mac?** [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac#how-to-install) is the official, recommended edition. You can also test Universal on Intel Macs and Apple Silicon. This is unofficial. On first launch, choose **Get TeleOS for Mac** or **Continue with Universal**. You can dismiss the notice. Universal remembers your choice in its own profile.

## How to install

Use a trusted copy of this repository on a [matching desktop](docs/targets.md). Use native Node.js with npm (24 recommended, 22.12 minimum) and Python 3.9 or newer. Check that Python runs as `py -3` on Windows or `python3` on Linux and macOS.

### With an agent

Have the agent follow the [preview setup guide](docs/agent-install-instructions.md) with you. This checkout is enough. You can skip Platform, the website, the Game Gallery and the other console edition.

### By hand

Open a terminal in this folder. On a fresh checkout, install the locked dependencies and check that the preview starts. The first run downloads the matching Electron runtime.

```sh
npm ci --ignore-scripts
npm run console:smoke
```

The check uses a temporary library and exits on its own. After it passes, start the console with the following command. Use this same command next time.

```sh
npm run console
```

On Linux, start your screen reader first. If it only announces the window, quit and run `npm run console -- --screen-reader`. See [screen reader setup](docs/console.md#screen-readers-on-linux).

Open **Signal Bench**. Press Enter twice to reach **Pulse 2**. Press **Ctrl+Enter** to go Home, select the game again and press Enter once more. You should see **Pulse 3**. On a Mac, use **⌘Return** to go Home.

## Make Your First Game

Start with a small game you can play together. The [game creation guide](docs/authoring.md) includes a starter, a local checker and instructions for testing in the console. You can do this offline without an account.

Paste this into Codex or Claude Code in your Universal checkout.

> Read docs/authoring.md and player/AGENTS.md.in. Ask me about my idea, players and controls. Help me make a first playable round in a new MyCartridges project outside this checkout. Let me play and give feedback, then help me test Home and resume. Keep changes in that project.

Prefer to build by hand? [Create a game](docs/authoring.md#create-one-project) and try **Harbor Lights**. Rotate tiles to guide a beam to the lighthouse. Open the new project's `site/index.html` in a browser to try it, then [open it in Universal](docs/console.md#add-a-local-game).

In a window, choose **Add Game → Add Manually → Choose Local**. Select the project's `cartridge.xml` and click **Open** or **Review**. Check the name, ID and requested access, then choose **Add to Library**. Keep the cartridge ID when you edit the game so it can find its saves.

## Updates

Keep this checkout and its [local data](#play-stats-and-saves) safe when changing preview builds. Universal doesn't update the console for you.

For game and controller updates, the preview needs the optional [channel helper](docs/updates.md#shop-markers). Go to **Settings → Updates** to [check sources](docs/console.md#update-checks) and review each installation. Daily checks start off. [GitHub CLI access](docs/updates.md#optional-account-access) is optional and lasts for one session. It lets you review private game and controller repositories. GitHub shop subscriptions use public repositories only.

## Play

Use the arrow keys to move, Enter to select and Escape to go back. In a game, Escape belongs to the game. [See all controls](docs/console.md#playing).

| On Home | Key |
| --- | --- |
| Game details or developer log | I or L |
| All Games | G |
| Controllers | C |
| Screenshot Gallery | V |
| Play Stats | S |
| Full screen on Windows and Linux | F11 |
| Power menu in a window | P |

**On a TV**, open Full Screen from Home. Press **Ctrl+Enter** during play to suspend. Choose **Power Off TeleOS** to close the console and leave the computer running.

### Gallery

Press **Ctrl+Shift+S** to take a screenshot. In [Gallery](docs/console.md#gallery), try a filter and save a copy alongside the original. Use ⌘ in place of Ctrl for ordinary Mac shortcuts.

### Controllers

You can play with a keyboard and mouse from the start. To try a physical controller, follow the [controller setup guide](docs/controllers.md#device-build-and-limits) for your computer. The preview requires a separate helper and your permission to use devices.

### Games and logs

[Add a local game](docs/console.md#add-a-local-game) from its folder or `cartridge.xml`. Review the source before playing. Games start offline unless you [allow Internet access](docs/console.md#game-internet-access) for that launch. If a game includes a [developer log](docs/console.md#window-and-log-controls), press **Ctrl+L** during play to read it.

### Browse shops

Open **Discover** to browse, check a listing or keep a wishlist. From **Manage Shops**, [add a local shop](docs/console.md#add-a-local-shop) or [review a public GitHub shop](docs/console.md#add-a-public-shop). You can also [make a shop](docs/authoring.md#create-one-project) for your games.

## Play Stats and saves

[Play Stats](docs/console.md#play-stats) shows when you played and for how long. Games decide what progress to save. Suspending keeps your place only while the console stays open.

The interactive preview keeps settings, history and game data in [`.local/console-v1/`](docs/console.md#data-and-limits) inside this checkout. **Git doesn't back up that folder.** Close the console before backing it up. Keep your own game projects safe separately. Universal leaves TeleOS for Mac libraries alone.

## More

[Console guide](docs/console.md) · [Build options and tests](docs/development.md) · [Optional Comet Run and Game Gallery resources](docs/resources.md) · [Contributing to Universal](AGENTS.md)

## License

TeleOS Universal uses the [MIT License](LICENSE). See [NOTICE](NOTICE) for the runtime, dependencies and separate terms for games and other content.
