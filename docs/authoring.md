# Make a personal project

Choose one project with its author. Read the [player agreement](../player/AGENTS.md.in) and any instructions in the chosen folder. A creative request leaves contributor settings, the console and other projects alone.

For a first game, use only the Universal checkout and the chosen game folder. The starter and checker ship here. You can skip Platform, the website, the Game Gallery, other games and the Mac checkout. The specification links below are reading material.

## Offer a short playtest

Use the [optional game-testing guide](agent-game-testing.md) for a short check of the change. For menu edits, compare movement with visible neighbors and hold the button across a confirmation. Save the full list for a planned playtest. Extracted previews include `GAME-TESTING.md` beside `AGENTS.md`.

## Plan progress with the player

**Use [Universal Saves spec 1](game-saves.md) by default for every game with persistent progress.** Choose independent campaigns or a single shared scorebook. Ship the validator and API integration in the selected game. Test a cold relaunch, an offline transfer and a damaged file.

**Updating a game?** Check for an existing `portableSaves` declaration first. Keep the cartridge ID, supported API and older readable schemas working. If the game uses browser storage or custom files, explain what should travel and propose Universal Saves for the next progress change. Keep unrelated edits scoped. Protect old keys and custom backups. Test cancellation, rollback and import with disposable copies before offering a migration. Never rewrite a player’s data as part of development.

Read the [player guide](save-data.md) for the controls and recovery steps. A controller can inspect all data. Use a keyboard or mouse in windowed mode for transfer, deletion or replacement. Keep console code, other projects and the player's real data untouched.

## Start with the player

Ask one or two questions at a time. What should the player do in the opening seconds? Who will play, how many people are at the same TV, and which keys or controllers will they use? Agree on a title, one short goal and an easy retry. Ask about reading level, movement, audio, and rights to any supplied artwork. Try a first playable round together before deciding what to add.

Use a trusted Universal checkout for the following commands. Replace each uppercase path with the intended absolute path and keep the quotes. The existing tools require Node.js 22.12 or newer. They work offline without installing packages. For a custom game, check available tools with the following command.

```sh
node "UNIVERSAL/tools/project.cjs" --tools
```

It checks known filenames on the search path and standard Mac Blender locations. It never runs the tools. Check versioned installations separately. Offer Blender if missing and explain its use for original models, lighting and sprites. Ask before installing it, a package manager or any other optional tool. A player can decline and keep working with local web graphics. Ask separately before network use, paid services, browser downloads, accounts or publishing. Keep credentials and shell settings private.

## Choose a workspace

Use an author-owned folder outside the console checkout, installed app, linked game copies, existing libraries and other repositories. Inside it use these exact locations. Keep a separate working tree for each project.

| Type | Project folder | Definition |
| --- | --- | --- |
| `game` | `MyCartridges/Game Name` | [cartridge.xml](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/CARTRIDGE-SPEC.md) |
| `controller` | `MyControllers/Profile Name` | [Controller.xml](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/CONTROLLER-SPEC.md) |
| `shop` | `MyShops/Projects/Shop Name` | [TeleOS-Shop.xml](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/SHOP-SPEC.md) |

A project is one real directory directly under its personal folder. Avoid links, borrowed repositories, ambiguous names and ID changes. Keep subscriptions, grants, receipts, photos and caches separate. For edits, first confirm the exact existing project with its owner. Respect uncommitted changes. Never search a home directory to find a project.

## Create one project

Create the chosen personal parent directory first. Leave the final project folder absent. Run **one** of these examples with a new name. A trusted checkout of Universal provides the starter files. All writes go inside the single new project.

```sh
node "UNIVERSAL/tools/create.cjs" game "WORKSPACE/MyCartridges/Harbor Lights"
node "UNIVERSAL/tools/create.cjs" controller "WORKSPACE/MyControllers/Workshop Pad"
node "UNIVERSAL/tools/create.cjs" shop "WORKSPACE/MyShops/Projects/Workshop Games"
```

The [creator](../tools/create.cjs) checks sibling names without opening their manifests, generates a random lowercase ID, writes the definition last and validates its work. It never refreshes an existing project. Preserve the new ID across edits and releases. Inspect any incomplete folder after an error. Do not retry on top of it. The tool does not initialize Git, make subscriptions, install mappings or start the game.

- **Game** creates the offline starter below with its own cover. In a window, choose **Add Game → Add Manually → Choose Local** and select the project's `cartridge.xml`. Use the picker's Open or Review button. Check the title, ID and access, then choose **Add to Library**. Review changes again after editing. Keep tests in a separate profile.
- **Controller** creates a schema 1 mapping with a fictional vendor match. Replace that match with the verified name for your device. Compare the physical button positions and test the mapping in isolation. Importing copies the XML. Editing your project leaves the installed copy alone.
- **Shop** creates an empty format 1 catalog. Replace the sample publisher and description, add a named collection and include only reviewed content. For example, copy your own mapping into `Pad/Controller.xml` **inside the shop**, keep its notices and add the following collection immediately before `</shop>`. Use the actual ID from your mapping.

```xml
<collection name="Controls">
  <controller id="personal.controller.your-id">
    <folder>Pad</folder>
  </controller>
</collection>
```

The first cross-reader check used the pinned Mac CartridgeKit on 30 disposable projects. It accepted ten of each type, including accented, non-Latin and 64-character names. This check covers the file formats. The Mac console and hardware were outside the test.

## Try the game starter

[Harbor Lights](../player/harbor/index.html) is an original, silent, single-player puzzle. Open the local HTML file in a browser to try it without a server. Direct a beam from the setting sun to the lighthouse. Move with the arrows, press Enter to rotate a tile or Z to turn it back. Press P to pause and R to reset the current round. On a standard gamepad use the directional pad, bottom face button, right face button, Start and top face button respectively. You can also tap a tile. Win the third round to play again. Each session starts fresh.

Change the routes in [circuit.js](../player/harbor/circuit.js) inside your own copy. The [test solver](../tests/harbor.test.cjs) checks that each starting board needs a move and can be solved through its visible ports. A browser preview covers local rendering and basic input. Test the actual cartridge in the console for Home, resume and controller handoff.

To test the full path in a **disposable** console, use `npm run console:smoke -- --snapshot` in a prepared Universal checkout. The launcher creates a fresh starter under a temporary author workspace. The [desktop check](../src/checks/starter.cjs) compares the file fingerprint at review and after removal, plays through the three rounds, suspends and resumes, simulates disconnect and reconnect and retries the game. The regular check injects synthetic gamepad frames. With the [virtual controller service](controllers.md) it uses that service instead. Neither demonstrates a physical controller. A standalone preview omits the creator and its project.

The new project's README includes a reminder for authors and coding agents. Harbor Lights has no lasting progress. When adding it, use the [working examples](game-saves.md#choose-one-model) and keep the validator inside the game site. For an existing project, follow the [update guidance](#plan-progress-with-the-player) without running the creator again.

## After a playtest

Use the disposable checks above when possible. If you tested a new version in the player’s usual Universal checkout with their permission, leave the update visible for them. Select **Mark as Unread** in Game Details or the cover’s context menu. You can also mark the game from that checkout without launching a window.

```sh
npm run cartridge:unread -- example.bench
```

Use the exact `id` from the opening `<cartridge>` tag in `cartridge.xml`. For the included Comet Run, use `npm run cartridge:unread -- teleos.comet-run`. For a [custom preview](resources.md#preview-a-fork-on-home), repeat the same `--profile` and `--root` arguments you used to play. The usual and custom libraries stay separate. For a [standalone preview](previews.md#after-a-playtest), run its own executable.

The [command](../tools/mark-unread.cjs) checks the selected build offline. An open console sets the badge itself and confirms the write. If the console misses the first notification, the command signals the same request again within its five-second wait. When the console is closed, the command takes the same library lock and checks the installed games. It leaves the player’s saves, activity and Home order alone. Playing the marked build clears the dot.

The command reports success with status 0. A missing ID returns 64 and lists the available IDs. If you see no games, check the checkout and profile. Open the intended library at least once and approve any new local game in the console first. Status 74 means the write could not be confirmed. Check the dot in Game Details or close the console and try again. Leave the library lock in place.

## Mark controls that need a window

File inputs and download links are available only in a window. If a button opens a picker or starts a download, mark the button too. Both editions recognize this attribute, including on controls inserted during play.

```html
<button type="button" data-teleos-windowed>Import scorecard</button>
```

When a control changes purpose, set or remove `data-teleos-windowed` on the control. Changing a CSS class alone can leave the previous button state in place. Check the transition into fullscreen and back, including any controls the game already disabled. The [host checks file requests](architecture.md) independently.

## Find a controller name

When authoring a controller profile, you can [list connected controllers](controllers.md#list-controller-identities) on your own desktop and copy a matching XML line into `Controller.xml`. Making a game or checking a profile works without this step.

## Check one project

```sh
node "UNIVERSAL/tools/project.cjs" --check game "WORKSPACE/MyCartridges/Game Name"
node "UNIVERSAL/tools/project.cjs" --check controller "WORKSPACE/MyControllers/Profile Name"
node "UNIVERSAL/tools/project.cjs" --check shop "WORKSPACE/MyShops/Projects/Shop Name"
```

Run only the relevant line. The [review tool](../tools/project.cjs) reads the selected project without executing scripts or requesting a listing. The game checker covers the declared site, so leave private assets and packaging output outside that site. A shop may include local packages. Check each independently before deciding to distribute it. A companion website path never grants write or deployment permission.

For a GitHub shop moving a game between repositories or folders, [keep the old source history](resources.md#move-a-listed-game) and check the catalog and companion file together.

## Make a checkpoint

Keep work, dependencies, ignored output, tests and checkpoints in the chosen project. For a new project without Git, initialize its own repository with `git init -b main` **inside the new project**. Verify the Git executable and inspect repository configuration first. Never fall through to a parent repository. For an independent root check using an existing, empty scratch directory outside the project, run the relevant form of this command.

```sh
node "UNIVERSAL/tools/project.cjs" --checkpoint game "WORKSPACE/MyCartridges/Game Name" "GIT_EXECUTABLE" "EMPTY_FOLDER"
```

The check reads only local metadata and identifies instruction files. It requires a recent Git with `--no-lazy-fetch` and refuses linked storage, custom filters and ambiguous roots. Read the identified instructions and inspect the full status, branch and any remote URLs. Recheck `git rev-parse --show-toplevel` immediately before staging named files. Verify the staged diff and exclude credentials, local settings, caches, captures and saves. Make a local checkpoint before risky edits. Review [rights and notices](resources.md#check-the-distribution-notices) and ask separately before publishing.
