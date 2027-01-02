# TeleOS Universal

[Official website · teleos.games](https://teleos.games/)

Turn a Windows or Linux PC into a living-room game console. Take off in **Comet Run**, solo or with up to three friends. Press Home to pause, then come back to the same spot. Browse more games in the [TeleOS Game Gallery](https://teleos.games/game-gallery/).

[**How to install**](#how-to-install) · [**Make Your First Game**](#make-your-first-game) · [Controls](#play) · [Saves and backups](#play-stats-and-saves) · [What’s new](CHANGELOG.md)

> [!NOTE]
> **Development preview** for Windows and Linux on x64 and ARM64. Run from source in a separate folder. There’s no public installer yet. See [what’s been tested](docs/targets.md#preview-status). **On a Mac?** Start with [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac#how-to-install), the official Mac edition.

[![Watch Pass the controller on teleos.games](https://teleos.games/media/poster.jpg)](https://teleos.games/overview/)

**[Pass the controller](https://teleos.games/overview/)** · 2:55 · An evening with TeleOS, from setup to your first multiplayer race.

[Download the overview](https://teleos.games/media/overview.mp4) · [Transcript and chapters](https://teleos.games/overview/#transcript) · [English captions](https://teleos.games/media/overview.en.vtt)

**[Follow the compass](https://teleos.games/overview/release/)** · 1:21 · See Universal Saves and Gallery backups in the TeleOS 3.0 trailer.

*The overview combines Mac 2.0–2.1 footage with preview scenes. The Gallery examples show Universal with keyboard controls. Other console screenshots show the Mac edition, which shares the Home artwork and music. Desktop shortcuts and newer Settings screens differ.*

## How to install

Use a [supported desktop and CPU](docs/targets.md#preview-status), Git, native Node.js with npm (24 recommended, 22.12 minimum) and Python 3.9 or newer. Check that Python runs as `py -3` on Windows or `python3` on Linux. Start from a repository you trust. You need only this edition to play or create games.

### Recommended · Paste this into Codex or Claude Code

> Help me set up TeleOS Universal on this Windows or Linux computer in a new folder. Use https://github.com/someone-in-texas/TeleOS-Universal or my existing trusted Universal checkout. Read docs/agent-install-instructions.md, check the prerequisites with me and try Comet Run in a temporary library. Ask before any optional downloads. Preserve existing installations and saves.

<details>
<summary>Copy as one line</summary>

```text
Help me set up TeleOS Universal on this Windows or Linux computer in a new folder. Use https://github.com/someone-in-texas/TeleOS-Universal or my existing trusted Universal checkout. Read docs/agent-install-instructions.md, check the prerequisites with me and try Comet Run in a temporary library. Ask before any optional downloads. Preserve existing installations and saves.
```

</details>

[Read the installation guide](docs/agent-install-instructions.md) · [Create your own game](docs/authoring.md) · [How updates work](docs/updates.md)

### Install by hand

Already have a checkout? Keep it and its [local data](#play-stats-and-saves) together. For a fresh start, use an empty location.

```sh
git clone https://github.com/someone-in-texas/TeleOS-Universal.git
cd TeleOS-Universal
```

In the new folder, install the locked dependencies and check that the preview starts. The first run downloads the matching Electron runtime.

```sh
npm ci --ignore-scripts
npm run console:smoke
```

The check uses a temporary library and exits on its own. After it passes, start the console with the following command. Use this same command next time.

```sh
npm run console
```

On Linux, start your screen reader first. If it only announces the window, quit and run `npm run console -- --screen-reader`. See [screen reader setup](docs/console.md#screen-readers-on-linux).

Open **Comet Run** and start a flight. Press **Ctrl+Enter** to go Home, then select Comet Run again. Your flight resumes where you left off. On a Mac, use **⌘Return** to go Home.

You can also test Universal on Intel Macs and Apple silicon. This is an unofficial development option. At first launch choose **Get TeleOS for Mac** or **Continue with Universal**. Universal remembers the choice in its own profile.

## Make Your First Game

Start with a small game you can play together. The [game creation guide](docs/authoring.md) includes a starter, a local checker and instructions for testing in the console. You can do this offline without an account.

Paste this into Codex or Claude Code in your Universal checkout.

The [optional game-testing guide](docs/agent-game-testing.md) has a one-minute check for quick edits and a longer checklist for playtests.

> Read docs/authoring.md and player/AGENTS.md.in. Ask me about my idea, players and controls. Help me make a first playable round in a new MyCartridges project outside this checkout. Let me play and give feedback, then help me test Home and resume. Keep changes in that project.

<details>
<summary>Copy as one line</summary>

```text
Read docs/authoring.md and player/AGENTS.md.in. Ask me about my idea, players and controls. Help me make a first playable round in a new MyCartridges project outside this checkout. Let me play and give feedback, then help me test Home and resume. Keep changes in that project.
```

</details>

Prefer to build by hand? [Create a game](docs/authoring.md#create-one-project) and try **Harbor Lights**. Rotate tiles to guide a beam to the lighthouse. Open the new project's `site/index.html` in a browser to try it, then [open it in Universal](docs/console.md#add-a-local-game).

In a window, choose **Add Game → Add Manually → Choose Local**. Select the project's `cartridge.xml` and click **Open** or **Review**. Check the name, ID and requested access, then choose **Add to Library**. Keep the cartridge ID when you edit the game so it can find its saves.

![Comet Run on Home with a charging Mac at 68% beside the clock](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/home.jpg)

## Updates

Keep this checkout and its [local data](#play-stats-and-saves) safe when changing preview builds. **Settings → System → TeleOS updates** shows your version, build and [update help](docs/console-updates.md). Eligible official desktop copies check GitHub for published TeleOS releases by default. You can turn **TeleOS checks** off. Nothing installs automatically.

On Windows and Linux, `npm run console` prepares the [source checker](docs/updates.md#shop-markers) automatically. You can check for updates even without a C compiler. Go to **Settings → Updates → Review updates** for both switches and [source review](docs/console.md#update-checks). **Game and controller checks** start off. When asked, choose **Yes**, **Not now** to wait for the next upgrade or **No** to stop future prompts. Only reviewed sources can be checked. [GitHub CLI access](docs/updates.md#optional-account-access) is optional and lasts for one session. It lets you review private game and controller repositories. GitHub shop subscriptions use public repositories only.

![Settings shows an available update for an example game](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/updates.jpg)

## Build options

**Comet Run** comes with Universal. You can play offline, start six independent pilot files and [make your own games](#make-your-first-game). On first launch Universal checks [Comet Run’s releases](https://github.com/someone-in-texas/Comet-Run-for-TeleOS) for the latest compatible version and installs it in `MyCartridges/teleos.comet-run`. When offline or unable to verify a newer release, it installs [5.1.0](https://github.com/someone-in-texas/Comet-Run-for-TeleOS/tree/bdea7440bc73122929ba80ed659dadbc21ddc281). Updating Universal leaves an existing game in place. Close the game and choose **Game Details → Remove from Library…** to take it off Home. Your pilots stay safe. [Reinstall from the Game Gallery](docs/console.md#installing-a-gallery-package) any time.

![Four pilots approach the checkered finish in Sunset Canyon in Comet Run 5.1.0](https://raw.githubusercontent.com/someone-in-texas/Comet-Run-for-TeleOS/bdea7440bc73122929ba80ed659dadbc21ddc281/docs/images/comet-finish.jpg)

The Twilight sky, controller mark and menu sounds are included. Adjust the Home music in **Settings → Sound**.

[Physical controllers](docs/controllers.md#device-build-and-limits) and [managed GitHub installs](docs/updates.md#shop-markers) have separate setup steps.

The [included resources](docs/resources.md#try-comet-run-and-the-home-theme) also cover the Nintendo Switch Pro Controller and Wireless HORIPAD profiles and [Game Gallery 1.2.12](https://github.com/someone-in-texas/TeleOS-Game-Gallery/tree/1b7994e8e41a737829f1e857ecdd30cd6f380696). Install other games individually. To help develop the console, start with the [contributor guide](docs/agent-console-development.md).

## Play

Use the arrow keys to move, Enter to select and Escape to go back. In a game, Escape belongs to the game. Press **Ctrl+Enter** to suspend and go Home, or move the pointer to the top edge and click **Home**. Choose **Resume** to continue. Use ⌘ in place of Ctrl for ordinary Mac shortcuts.

| Action | Keyboard or mouse | Controller with the optional helper |
| --- | --- | --- |
| Choose a game or tool | Arrows, scroll or hover | D-pad or left stick |
| Play, resume or select | Click, Enter or Space | A |
| Back | Escape | B |
| All Games | G | Down twice from a cover, then A |
| Game Details | I or right-click a cover | X |
| Suspend and return Home | Ctrl+Enter or Ctrl+H | Home or Menu + View |
| Close a suspended game | Backspace on Home, then confirm | X → Close Game |
| Controllers | C on Home | Controllers |
| Take a screenshot | Ctrl+Shift+S | Capture |
| Gallery | V on Home | Gallery |
| Developer Log | L on Home | X → Developer Log |
| Play Stats | S on Home | Play Stats |
| Discover | Ctrl+B | Discover |
| Settings | Ctrl+Comma | Settings |
| Power Off TeleOS | P or the power icon on Home | Up from a game cover, then A |
| Full screen on Windows and Linux | F11 | Mouse or keyboard only |

### Keyboard & Mouse

Open **Settings → Keyboard & Mouse** to [change a shortcut](docs/console.md#keyboard--mouse). Choose the action and press Ctrl with the key you want. Escape cancels the change. [See all controls](docs/console.md#playing).

![Keyboard & Mouse with six shortcuts and individual clear and restore buttons](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/keyboard-mouse.jpg)

### Battery

On a laptop, look beside the clock for the [battery indicator](docs/console.md#power-indicators). A lightning bolt means charging. A plug means external power. If the computer doesn’t report a battery, you might see no percentage. Below 15% on battery power, look for a reminder to plug in.

<img src="https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/mac-warning.png" width="454" alt="Mac battery low at 14% with a prompt to connect the Mac to power">

### All Games

Home shows up to 20 covers. With more games installed, a four-square **All Games** tile appears just before **Add Game**. It opens the list at game 20 in the current order. The bottom **All Games** button and **G** still start at the top. **Go To** or resuming a game farther down the list can temporarily put its cover in the last slot.

Home puts unplayed titles first, followed by recent games. In [All Games](docs/console.md#library), press Left or Right to change the order. Select a title to play it, see its stats or choose **Go To** to jump to its cover. Use **Refresh Library** to check for changes.

## Gallery

Press **Ctrl+Shift+S** to capture a moment. On Home, press **V** to open [Gallery](docs/console.md#gallery). Select a picture and press Enter to see it full size.

![Universal’s Gallery with five Comet Run captures and one Home screen](https://teleos.games/assets/screens/gallery.webp)

Press Enter again to try a filter. **Save a Copy** keeps the original. In a window, use the folder button to find your pictures. Visit **Settings → Save Data → Gallery** to compare storage by game or export a group.

![Neon Glow on a four-player Comet Run race with Save a Copy at the lower right](https://teleos.games/assets/screens/photo-filters.webp)

## Controllers

You can play with a keyboard and mouse from the start. To try a physical controller, follow the [controller setup guide](docs/controllers.md#device-build-and-limits) for your computer. The preview requires a separate helper and your permission to use devices.

Open **Controllers** to see the charge each controller reports. A low battery warning shows the player number and matching lights. Two lavender lights mean Player 2.

<img src="https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/battery-warning.png" width="454" alt="A temporary low battery warning identifies Player 2 by number and two lavender lights">

### Hand a game to someone else

In a solo game, press a button on Player 2’s controller. While the hint is visible, press **Home** on that controller to open **Change Order**. You can also get there from **Controllers** on Home.

<img src="https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/player-hint.png" width="454" alt="The Player 2 hint shows two lights and the path to Change Order">

Press **X** on the controller you want to use as Player 1. To swap two other seats, select a controller and then its destination. Return Home and resume the game.

## Power off

On Home, press **P** or click the power icon beside the clock, even in full screen. With a controller, press **Up** from a game cover, then **A**. TeleOS warns that it will try to disconnect supported controllers. **Cancel** is selected first. Press **Down**, then **A** to confirm. Press **B** to cancel.

Closing the window or choosing Quit also shows **Shutting down TeleOS**. Mouse and keyboard users skip the controller warning. If a game is open, TeleOS still asks before closing it because you could lose unsaved progress. The current SDL controller service stops input and rumble. You may need to turn controllers off by hand. The computer stays on.

## On a TV

![The TeleOS Game Gallery on a TV with two white concept controllers on a coffee table](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/game-night.jpg)

Choose **Full Screen** on Home. In **Settings**, try **TV scaling** and **Start in full screen**. Set up local games and controllers in a window before settling in to play.

## Games and logs

### Local games

[Add a local game](docs/console.md#add-a-local-game) by choosing its `cartridge.xml`. The game stays in its own folder. To find several games, use **Find Games in a Folder**. Review the source before playing. Games start offline unless you [allow Internet access](docs/console.md#game-internet-access) for that launch.

### Games from GitHub

On Windows and Linux, the launcher builds the [native channel helper](docs/updates.md#shop-markers) when a suitable compiler is available. **Checks only** means you can look for updates but need the native helper to install from GitHub. With that helper, choose **Add Game → Add Manually → From GitHub**. Paste the repository address and [review the source](docs/console.md#add-from-github), revision and requested access. Installing creates a separate copy in your library.

### New games and blue update dots

Game Details shows **New · Never played** until you play a game. A blue dot marks an unread update. Right-click a cover to open **Game Details**, read the [Developer Log](docs/console.md#window-and-log-controls) when available or choose **Mark as Unread**. During play, press **Ctrl+L** to read the game’s log.

After a playtest, you or your agent can [restore the blue dot](docs/authoring.md#after-a-playtest) without reopening the game. Run this in the Universal checkout that you played from. Replace the last argument with the ID from your game’s `cartridge.xml`.

```sh
npm run cartridge:unread -- teleos.comet-run
```

The game keeps its saves, play time and position on Home.

When Home shows an update count next to TeleOS, select it to [review available updates](docs/console.md#update-checks).

## Browse shops

Open **Discover** to browse a shop and see what’s new. The official Game Gallery is included. From **Manage Shops**, [add a local shop](docs/console.md#add-a-local-shop) or [review a public GitHub shop](docs/console.md#add-a-public-shop).

![Discover with the official TeleOS Game Gallery selected and notifications on](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/shop-selector.jpg)

Open a game for screenshots, controls and installation details. Read the source and requested access before you decide.

![Lantern Isles details with captioned previews](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/shop-details.jpg)

Save a title to your wishlist to find it later. Your wishlist stays on this computer.

![Private offline wishlist with games from the TeleOS Game Gallery](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/wishlist.jpg)

### Install with a controller

With [controller support](docs/controllers.md) and the native channel helper, open [an eligible listing](docs/console.md#installing-a-gallery-package) and choose **Install**. Review the source first. The prompt starts on **Cancel**. Release all controls, press Right, release it, then press **A** alone on the same controller. Back or Home cancels. Some listings need a preview or approval in a window first.

When a listing changes repositories or folders, use [Review New Source](docs/console.md#review-a-source-change) to compare the old and new locations. You can keep playing while you decide. Updates to an installed copy need a separate confirmation.

### Make a shop catalog

The [project guide](docs/authoring.md#create-one-project) can start an empty shop in its own folder. Add a named collection with your own games or controller mappings. [Check the shop offline](docs/authoring.md#check-one-project) before trying it in Discover.

## Play Stats and saves

![Play Stats calendar with illustrative test activity](https://raw.githubusercontent.com/someone-in-texas/TeleOS-for-Mac/fc3e814f16f52e65c06a2c87944fab8f150630aa/docs/images/play-stats.jpg)

[Play Stats](docs/console.md#play-stats) shows when you played and for how long. Move between dates with the arrows. Tab to a game and press Enter to see just that game’s history.

With a controller, use the D-pad or stick to move around the calendar. Press **A** to move to the totals on the right. **Left** and **Right** switch between Day, Month and All Time. Press **Down** or **A** to enter the game list, then **Up** and **Down** to scroll. Press **A** on a game to filter, then **A** again to clear the filter. **B** returns to the selected date. Press **B** again to leave Play Stats.

Press Home to suspend a game while the console stays open. To keep progress after closing, save inside the game. Games that support **Universal Saves** appear in [Settings → Save Data](docs/save-data.md). Open a game to see its files, recover a version or transfer progress between computers. Games with their own storage may have different backup options.

Browse with a controller. To transfer, restore or delete data, use a keyboard or mouse in a window. Read the warning and check the destination before confirming. Back up screenshots separately from game progress.

The Universal preview keeps settings, screenshots and game-owned data in [`.local/console-v1/`](docs/console.md#data-and-limits). Universal Saves live in a separate folder under your computer account and belong to this library. **Git doesn't back up either location.** Before moving or removing this copy, export your saves and Gallery, quit TeleOS and back up the library and your own game projects. Universal leaves TeleOS for Mac libraries alone.

## More

**Tried the preview?** Run the [five-minute Compatibility Check](docs/testing.md) in Settings. Play a short game, test Home and resume, and review the optional local report. Nothing is sent automatically. See [private reporting](SECURITY.md) for sensitive issues.

[Console guide](docs/console.md) · [Build options and tests](docs/development.md) · [Included resources](docs/resources.md) · [Contribute to Universal](docs/agent-console-development.md)

## License

TeleOS Universal uses the [MIT License](LICENSE). See [NOTICE](NOTICE) for the runtime, dependencies and separate terms for games and other content.

See the [media notice](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/NOTICE) for the original TeleOS for Mac screenshots and film.
