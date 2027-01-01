# Development console

From a checkout with the [native dependencies](../README.md#how-to-install), run `npm run console`. The first launch needs the locked Electron archive. Comet Run, the Game Gallery catalog, the Twilight sky and menu audio are included. The game works offline. The [contributor guide](agent-console-development.md) describes the separate Signal Bench test.

## Screen readers on Linux

Turn on the screen reader before opening Universal. When the desktop reports an active reader at startup, Universal requests Chromium’s accessibility tree. If the console announces only a window title, quit and relaunch with `npm run console -- --screen-reader`. For a standalone Linux preview, add `--screen-reader` to the preview command. This option lasts one session and skips automatic detection.

With Orca on Home, listen for the selected game’s name and player count. In focus mode, press **I** to open Game Details. Listen for Play Game or Resume Game. Press **Escape** to return to the selected game. **Shift+F10** opens its cover menu. Close the menu with **Escape**. Press **Ctrl+Shift+S** to take a screenshot. After “Screenshot saved,” press **V** for Gallery and check the title, time and effect. **Escape** returns to Home.

In Linux screen reader mode, try **Tab** from a game cover and **Enter** on Controllers. Use **Tab** to move down the list and **Shift+Tab** to move back up. The same keys work if you opened Controllers with **C**. Press **Escape** to return to Home.

Press **Enter** to play. **Ctrl+Enter** suspends the game and moves focus back to its cover. The game’s hidden controls should disappear. Resuming returns to the same game document.

With the suspended game selected on Home, press **Backspace** to open the close confirmation. **Cancel** has focus first. Press **Escape** to keep the session. To discard unsaved progress, press **Tab** and listen for **Close Game** before pressing **Enter**. In Orca’s Browse mode, the arrow keys can move the reading cursor while Cancel stays selected.

With a game selected, **L** opens its Developer Log if available. In the optional Signal Bench test, **Tab** should announce the “Start the check” link. Press **F6** to move to the log controls. **Tab** or **Shift+Tab** moves between Home, Back (when available), Reload and Play or Resume. **Enter** activates the focused button. Press **F6** again to leave the buttons and return to the document. The toolbar clears its focused button when you leave it. **Escape** goes back or returns to Home. The log and the console toolbar use separate documents. Some desktop accessibility tools report focus in both at once.

In Orca’s Browse mode, the reading cursor can reach a link before the link has keyboard focus. If **Enter** only focuses “Start the check” and the log stays open, press **Enter** again to follow the link.

For buttons, use **Tab** and listen for the button name before pressing **Enter**. For example, if the log fails to open while a game is suspended, **Tab** moves from Try Again to Resume. **Shift+Tab** moves back to Try Again.

The [Linux desktop adapter](../src/host/linux-desktop.cjs) reads the `ScreenReaderEnabled` property of `org.a11y.Status` on a local session bus through an optional system copy of `/usr/bin/gdbus`. It waits up to 350 ms for that command. Missing or unrecognized replies leave Chromium’s defaults in place. The console never writes the setting. The automatic check runs only at launch and skips smoke tests. In this mode the window detaches hidden content from the desktop accessibility tree and places notices in the same window. Each game supplies its own accessible content.

## Playing

| Intent | Keys |
| --- | --- |
| Move, select, return | Arrow keys, Enter or Space, Escape |
| Open the selected game’s details or log | I or L on Home |
| Library, Controllers, Gallery, Play Stats | G, C, V, S on Home |
| Suspend and return Home | Ctrl+Enter or Ctrl+H |
| Hide or minimize | Ctrl+Shift+H or Ctrl+M |
| Add Game, Help | Ctrl+O or Ctrl+Shift+/ |
| Close Game, Quit | Ctrl+Shift+W, Ctrl+Q or Ctrl+W |
| Log, Controllers, Discover, Settings, Play Stats | Ctrl+L, Ctrl+K, Ctrl+B, Ctrl+Comma, Ctrl+Y |
| Screenshot, Gallery | Ctrl+Shift+S, Ctrl+Shift+G |
| Full screen | F11 on Windows and Linux or ⌃⌘F on Mac |
| Close a suspended game | Backspace on Home, then confirm |
| Refresh All Games | Ctrl+R on Home |
| Power Off TeleOS | P on Home, including full screen |

On Mac use ⌘ in place of Ctrl for the ordinary shortcuts. Escape stays with the game. On Home, Add Game ends the shelf. With a controller that tile opens Discover. With the keyboard or mouse it also offers manual imports. The bottom legends follow the current input. Down enters the shortcuts. Down again reaches All Games.

Press **C**, **V** or **S** to open Controllers, Gallery or Play Stats. Escape returns to that button. Press **Tab** to move back to the cover. Opening All Games with **G** or using the app menu for Controllers, Gallery, Play Stats or Settings keeps your previous Home selection.

If a pointer leaves focus on **Full Screen** or **Windowed**, picking up a controller moves that focus to **Settings**. A first press of A leaves Settings selected. X can still open Game Details and Y can offer to close a suspended game. Back returns to Settings in either case.

On Home, press **P** or click the power icon beside the clock, even in full screen. With a controller, press **Up** from a game cover, then **A**. TeleOS warns that it will try to disconnect supported controllers. **Cancel** is selected first. Press **Down**, then **A** to confirm. Press **B** to cancel.

Closing the window or choosing Quit also shows **Shutting down TeleOS**. Mouse and keyboard users skip the controller warning. If a game is open, TeleOS still asks before closing it because you could lose unsaved progress. TeleOS stops input and closes games through their normal save handlers. The current SDL controller service stops input and rumble. You may need to turn controllers off by hand. The computer stays on. See [controller support](controllers.md).

Move the mouse and rest it on a cover for 180 ms to focus it. Scroll either way along the Home shelf or through Gallery photos. In Discover, scroll vertically for shelves and horizontally for listings. Pixel scrolling uses the dominant axis and a 50-pixel threshold. Each deliberate scroll that reaches the threshold moves one place. The console ignores [inertial events](https://github.com/chromium/chromium/blob/156.0.8078.159/third_party/blink/renderer/core/events/wheel_event.cc#L95-L106). If an event supplies neither momentum nor gesture phase information, a continuous burst in one direction advances once until a 150 ms pause. Physical trackpad and wheel behavior still need checking on each desktop.

### Navigate Settings

Open the gear, press **Ctrl+Comma** (**⌘,** on Mac) or use your own Settings shortcut. The menu fills the console window and remembers your last category until you quit. The first visit starts on Sound. Opening the menu leaves the window mode alone.

- Move up or down to preview categories. Press Right, A, Enter or Space to enter a page. Click a category or an action to select it with the mouse. Each column scrolls independently.
- Switch categories with the shoulder buttons or **[** and **]**. Lists with their own paging controls keep those controls. Use Tab or Shift+Tab to move within a pane.
- Press B or Escape to go back one level. A child screen returns to its row. A page returns to the categories. Back there returns to the screen that opened Settings. Left also returns to the categories unless you are adjusting a value.
- **Display** controls TV scaling and launch mode. Use a keyboard or mouse to change the current window mode. **System** shows the platform, game runtime and display mode.
- **Help & About → About TeleOS Universal → Compatibility Check** opens a [five-minute test](testing.md) with its own temporary game and save. Review the results with any input. Saving a report requires a mouse or keyboard in windowed mode.
- **Shops → Manage Shops** uses Discover’s existing review and subscription controls. **Updates → Review updates** opens the list directly accessible from the Home update count. Opening the list leaves checks and installations up to you.

**Settings → Help & About → TeleOS Developer Log** opens a page for each release. Choose a version with the arrows or click its name. Shoulder buttons move five releases at a time. The current version appears first, with a build number, brief notes and sometimes an extra paragraph. Earlier entries include dates where known and label the [Mac release history](../reference/mac/README.md) separately. Back or Done returns to the same Settings row without resuming a game. **About TeleOS Universal** shows the exact 16-character build ID. The nearby controls guide uses your current shortcuts, with AirPlay guidance on Mac and display help elsewhere.

**Settings → Controllers** brings together menu haptics, automatic player lights, controller profiles, imports and Bluetooth Settings. Choose **Manage controllers** to assign players, test buttons or manage connections. Back returns to your selected player or Paired Controllers. If you opened Controllers directly from Home, Back from those screens returns to the first available row, usually **Change Order**.

Choose **Settings → Accessibility → Reduce motion** to stop the moving lights and focus transitions. The operating system’s reduced motion preference works independently. Unplayed games keep their amber outlines, and new arrivals or saved reminders still show sparkles on Discover.

### Manage storage and progress

Open **Settings → Save Data** or **Game Details → Save Data**. Check game sizes, active files, history, screenshots and available space. Close the game before a transfer. Browse with a controller. Use a keyboard or mouse in a window for file selection, exports, imports, restoration and removal. Review every proposed change before confirming it.

Follow the [offline transfer and recovery guide](save-data.md) for Comet Run, whole scorebooks, library backups, gallery copies and older builds. A backup of active files excludes screenshots and inactive history. Export those separately.

### Check Home audio

In **Settings → Sound**, use the minus and plus buttons or Left and Right on **Home music**. Each step stops at Off or 5. Select the row itself to cycle through all six levels. On Home, click the speaker to mute or restore the last audible level.

Run `npm run console` and select Comet Run. Set **Settings → Sound → Home music** to Off and leave **Menu sounds** on. Press Enter to launch, Ctrl+Enter to return Home and Enter again to resume. Listen for the launch chime, Home sound and shorter selection sound. Ctrl+Shift+S in the game should play the shutter sound on a successful capture.

Turn off **Menu sounds** to silence those cues. Raise **Home music** to hear the loop again. To compare the two [example shops](resources.md#optional-offline-shop-example), start with `npm run console -- --bundle official --orbit` after preparing Orbit Arcade. In Discover, switch shops quickly and listen for the last selection after the fade. Press M to mute just that shop. Return Home and check that the loop resumes where it left off.

### Add a local game

In a normal window, use a keyboard or mouse to open **Add Game → Add Manually → Choose Local…**. Select a trusted project's `cartridge.xml` and use the Open or Review button. On Linux, if Enter in the GTK location field closes the picker without a review, try again with **Open** (Alt+O on an English desktop). On Mac you can also select its folder. You can also open a reviewed local checkout. Choosing a local file never contacts a remote or updates the original project.

With a controller, **Add Game** opens Discover directly. When you leave Discover, **Back** returns to its Home button. Press **Up** to return to the shelf. The window icon next to **Add Manually** means you need a keyboard or mouse in a normal window. If switching to a controller moves the highlight off a desktop action, check the new selection before pressing **A** again.

Use **Find Games in a Folder…** to choose a directory on any desktop. A direct `cartridge.xml` takes priority, even if it needs repair. Otherwise Universal looks one level inside for up to 128 visible folders, skipping links, hidden names and `MyShops`. The list keeps the first usable declaration for each ID in folder name order. Select one title to review its files. Only that game's location can be remembered. Selecting a directory does not subscribe you to future additions.

The [local checker](resources.md#local-cartridge-validation) can inspect a project first. Only use projects you trust and keep private data out of the game tree. Review the title, ID, declared minimum version and size before you choose **Add to Library**. A game can change saves for its ID. Use a unique ID for independent projects. Cancel has focus first. Losing focus or switching to a controller or full screen ends review.

The reference stays in this checkout's private console state. The game stays in its original folder. Returning to Home or reactivating the window on the shelf checks known manifests and entry pages. Modified times trigger a rescan. Identical bytes alone produce no update badge. Use Refresh All Games to check other assets and find restored folders. Choose the affected title under Add Manually to review new files or remove a missing reference. An approved update takes effect on the next fresh launch. Resume keeps the previous document.

Close Comet Run before choosing **Game Details → Remove from Library…** for the starter. This keeps a recovery copy in a hidden `.Game-Recovery-` folder under MyCartridges and leaves all pilot files intact. Restarting the console respects your choice. To play again, [install Comet Run from the Game Gallery](#installing-a-gallery-package).

From Game Details in a normal window, reveal the selected manifest in your file manager. **Remove from Library…** is available for an external game once you close it. The original folder, saves and history remain intact. To move a project, remove its reference and choose the new file.

### Game Internet access

Most games run offline. A game that declares `network="https"` asks for a decision each time you start it. Review the ID and title. **Cancel** leaves your current game alone. **Play Offline** keeps Internet requests blocked. Online features may be unavailable. Choose **Allow Once & Play** with a keyboard or mouse in a normal window only if you trust the developer and the servers the game may use.

Online games can load new scripts and send anything the game can read, including saved progress and files you give it. Access continues when you return Home and resume the same game. Close the game to end access. Its developer log opens in a separate offline reader. The [current restrictions](architecture.md) include public hostnames on port 443, local navigation, no redirects and offline workers. These are development safeguards. Tests use simulated hosts. Live multiplayer, proxy and platform behavior need independent verification.

### Add from GitHub

From a development checkout, [build and verify the channel helper](updates.md#shop-markers) and start `npm run console -- --channels BUILD_ID`. Use the local build digest in place of `BUILD_ID`. Close any running game, including a suspended one, and let photo writes finish.

1. In a normal window, choose **Add Game → Add Manually → From GitHub…** or **Settings → Controllers → Import Controller… → From GitHub…**.
2. Enter the repository URL in the form `https://github.com/owner/project`. Use a public repository unless [GitHub CLI access](updates.md#optional-account-access) is enabled. Omit credentials, branch names, file paths and query strings. **Review Address** shows the destination locally. Escape cancels.
3. **Check Source** contacts GitHub anonymously by default. If [GitHub CLI access](updates.md#optional-account-access) is on, both the source check and download review identify the use of your login. The package needs a root `cartridge.xml` or `Controller.xml`. Review the owner and repository IDs, branch, selected revision, access and update policy. Scroll or use Page Down to see the remaining fields. Only continue if you trust the source.
4. Select the checkbox and choose **Install Game** or **Import Controller**. Each review starts with Cancel selected. Full screen, losing focus or switching to a controller ends review. A game gets an independent copy in `MyCartridges`. Only the mapping XML goes into `MyControllers`.

**Settings → Updates** follows the [selected repository](updates.md#direct-repository-exports), including when the XML suggests a different upstream. Choose **Review & Install** for an available update. The previous copy remains in a recovery folder. A commit can change the game without changing its display version. Review the revision too. A repository import cannot take over another copy with the same ID.

### Library

Home shows up to 20 covers. With more games installed, a four-square **All Games** tile appears just before **Add Game**. It opens the list at game 20 in the current order. The bottom **All Games** button and **G** still start at the top. **Go To** or resuming a game farther down the list can temporarily put its cover in the last slot.

Home shows unplayed titles first, followed by recent games. All Games has a separate order. Click the order at the top, use the arrows next to it or press Left, Right or the bracket keys. Changing the order returns to the first row. The eight choices are Home order, Alphabetical, First played, Last played, Play time, Days played, Last updated and Players.

A blue dot marks an unread update. Universal compares the version, update date and entry digest with the last played revision. A manual mark stays set until play.

Some older Universal records have a last play time but no saved revision. For these, an update dated after the local day of play gets a dot. If the game has no dot, the library remembers its current revision so it can recognize a later edit on the same day. This check uses only Universal’s own history.

Select a title to see its release, player count and last play time. A record with only daily totals shows the date. **Play** shows **Resume** for a paused game. **Go To** selects its cover on Home. **Developer Log** stays dimmed when there is no log. **Play Stats** opens the selected game's history.

All Games shows the first library issue under the sort control. **Refresh Library** checks all included games, reviewed local folders and the console's own `MyCartridges` directory. It shows up to four issues. In a [fork preview](resources.md#preview-a-fork-on-home), unplayed bundled games follow destination folder order. Entry pages up to 2 MiB contribute to the unread indicator. Every bundled entry is verified at launch regardless of size.

After testing an update, [mark the game as unread](authoring.md#after-a-playtest) from Game Details or the command line. The active console remains the only writer. It watches its own library for a short-lived request containing a cartridge ID. A fresh lock identifies each session, so a later launch ignores old requests. The command waits up to five seconds for confirmation. If directory notifications are unavailable, use Game Details or run the command with the console closed.

### New games in MyCartridges

After the console creates its library, you can put a project in its own visible folder under `.local/console-v1/MyCartridges/`. Keep checkouts and source projects elsewhere. Leave the library's `owner` file and any installed games in place. Use **All Games → Refresh Library → Review New Games…** or find the review list under **Add Manually**. Review one game at a time in a normal window. A new title can only run after approval. Removing it from Home leaves the files available for review.

Personal copies come first in folder order, then the included game and remembered external projects. Recent play also affects Home order. A direct `MyCartridges/cartridge.xml` takes priority over the children and blocks new package installs. Keep this layout for a single standalone game only. The host refuses to use that directory as one game if another package is alongside it. Resolve duplicate IDs before approving a new game. A missing or damaged installation record can block approval. Keep a private backup of your settings and files.

Universal never searches a home directory, nearby projects or another edition’s library. For a collection elsewhere, use **Find Games in a Folder…**.

Only one document can be suspended. Its badge stays on its cover when you select another game. From Settings, press Home to select the suspended cover again. With no suspended game, Home selects the first cover. Press Home or Escape on the shelf to resume. Starting a different title requires Close & Play. Cancel keeps your game suspended. From a shop listing, Cancel restores that listing. From Game Details or All Games, it returns to your previous selection on Home. The host checks the requested package before closing the first game, then waits for its renderer to retire before launching the second. Unsaved progress can be lost on close. If the suspended game's files disappear, you can still resume the existing session.

### Discover

After [preparing the optional Orbit Arcade export](resources.md#optional-offline-shop-example), use `npm run console -- --orbit` for both shops or `npm run console -- --bundle bench --orbit` to use only the test shop. The included Game Gallery lists five games. Browsing uses local images and tracks checked before playback. Public listing previews need a separate review or daily permission.

- Move left and right to choose a shop. Press Return or A to enter. With no shops, this opens **Manage Shops**. Up moves through notification, reminder, music, Wishlist and management controls. Brackets or shoulder buttons switch shops even while a control is selected.
- Move left and right through listings. Up, Down and the shoulder buttons change collections. Click the **Collection** count to open a list. The checkmark shows the current collection. Press Return to switch or Escape to keep your place. Each collection remembers its selection.
- Press **Up** from the first shelf or the first available row on a listing to reach **Shop options**. Move Left or Right between buttons and press A or Return to choose. Down or B returns to the same game or action. On the shelf, X toggles the wishlist heart and Y opens Refresh where available.
- On the shelf, click the refresh icon or press Backspace or Y to see the checks for that shop. A public shop shows its source review options. A local project offers **Review Local Files…**. Opening these controls leaves the saved catalog alone. Use a normal desktop window for approval. The offline example has no refresh control.
- Categories follow the curated collections. New arrivals are listings from newly added sources. Changing the order or a pin leaves arrival status alone.
- **Updates** shows checked offers from this shop, including versions you hid or muted on Home. Opening the shelf uses saved results. After the last update, selection follows the game or controller to **Installed**. Saved previews can also supply the player counts and genres used in filters.
- Press I or X on the selector to open Wishlist, on a listing to toggle a bookmark and within Wishlist to remove one. Bookmarks remain locally available across catalog changes. Matching uses opaque keys and never authorizes installation. A saved item with missing or conflicting identity appears unavailable.
- Wishlist shows five items at a time. Move with the arrows, jump five with the brackets or shoulder buttons, or click the heart beside a title to remove it. Open a saved listing and go back to return to the same row. The shop selector remembers the last shop you visited through Wishlist.
- Open a listing to see its cover, actions and previews together. Left and Right move between available actions. Up and Down move one row. A lock marks an unavailable action. Check the footer or hover over the lock for details.
- Use brackets or shoulder buttons to change the preview without leaving the current action. You can also click a thumbnail. Choose **Previews** or click the large image to enlarge it. Use the arrows to cycle through the pictures. Return closes the preview.
- Choose **About** to read the description, requirements and package source. Turn pages with the arrows, brackets or shoulder buttons. Return or Escape goes back. Click **Discover** in the heading to go straight to the shop selector.
- When your library has a managed copy, **About** identifies its update source. Finding the same game in another catalog leaves your original update settings intact. A private source is labeled **Private repository**.
- Press M or use the speaker control to mute one catalog. Each remembers its choice. Wishlist and Manage Shops are quiet. Home volume applies to all music. **Menu sounds** has its own switch. Automatic alerts and manual unread reminders are independent.

### Manage shops

Open **Manage Shops** in Discover or **Settings → Shops**. Up, Down and the shoulder buttons move between shops. You can also click a name. Left and Right move through the available actions for that shop. Changing the selection leaves your permissions alone. Check the source and version before you act, especially when names repeat. **Browse** opens the selected catalog. Back returns to the manager.

If a catalog is missing, its subscription stays in this list so you can repair or remove it. Use a keyboard or mouse in a normal window to change subscriptions, trust and controller approvals. Adding shops and opening projects are available alongside the selected shop’s controls.

The verified included Gallery has game trust on by default. Choose **Untrust** to turn it off while offline. Restoring trust needs a separate desktop confirmation in a normal window. This applies only to games and never approves drivers or system actions. Orbit Arcade always requires a local desktop review.

Select the Game Gallery and choose **Remove** to unsubscribe, even offline. This choice survives a restart, including when you reopen the official bundle. Use [Add Shop](#add-a-public-shop) with `https://github.com/someone-in-texas/TeleOS-Game-Gallery` to subscribe again. The same address works in a fork without a bundled Gallery. A manually added Gallery has a verified identity and starts with game trust, pad installs and daily checks off.

### Add a public shop

In a normal window, finish any game and go to **Discover → Manage Shops → Add Shop**. Enter a public `https://github.com/OWNER/REPOSITORY` URL. Review the address before **Check Source**. GitHub receives the repository name. Universal checks the catalog and declared media without an account. Linked package repositories stay offline during this step. A private repository, a renamed project or an anonymous rate limit can prevent a check.

Review the publisher, source URL, numeric owner and repository IDs, branch, commit and policy. Names and shop IDs can repeat. **Add Shop** checks the selection again and saves the catalog for offline browsing. The shop starts with daily checks, game trust and pad installs off. Choose the public shop in **Manage Shops** to change each setting separately. **Trust shop** also covers future game listings. **Untrust** works offline.

Browsing, adding a shop and [checking previews](#public-previews) work without the channel helper. Free listings with a pinned version and verified IDs use the [same package review](#installing-a-gallery-package) as the Gallery. A listing that omits the package ID or numeric GitHub IDs needs an explicit preview first.

If the saved catalog is missing but the listing history is intact, open **Refresh → Restore Catalog…**. **Remove** works offline. It clears permissions and pauses pinned updates from that shop. Bookmarks, installed games, mappings and saves stay in the library. Adding the same source again requires fresh permission. A listing in another shop cannot take over a pinned installation.

### Installing a repository recommendation

When the shop leaves the version open, use **Check Preview…** in a window first. The [channel helper](updates.md#shop-markers) is required to install. Choose **Review Installation…**, check both sources, then choose **Check Source**. Look for **Selected repository** under **Update source**. If the source changes during review, refresh the preview and check again.

These installations follow the selected repository. You can check for updates in **Settings → Updates** even after removing the shop. Use **Refresh Preview…** on a listing for the same repository to check for an update. Eligible updates also appear on the shop’s **Updates** shelf. Installing one clears it from that shelf. When a commit changes without a new version number, the review shows the two revisions. Trusted games with a checked version can use the controller confirmation. Untrusted games and all mappings require desktop review every time. Individual pad approvals require an explicit shop pin.

### Installing a public shop folder

A listing marked **Shop folder** contains its package in the shop repository. In a normal window, close any game, choose **Review Installation…** and review the source before **Check Source**. The file list comes from the original shop commit. A game’s declared upstream may appear separately. This step never contacts that upstream.

Select **Install Game** or **Import Controller** after checking the package, folder and file count. Untrusted games and all mappings require the desktop checkbox. A trusted game with a version can also use the controller confirmation. The independent copy does not require the update helper. Only the mapping XML is installed for a controller. Removing the shop keeps the copy playable. A declared upstream may be checked separately under [Settings → Updates](#update-checks).

### Installing a Gallery package

In a **TeleOS Boot** session with gamepads enabled, open Discover and select a free game from a trusted shop. Choose **Check Preview…** if the version is missing. Press Details for the public sources. Release all controls, press Right, release, then confirm on the same gamepad. This checks the listing only. Review **Install…** or **Update…** separately with the same gesture. Press Back or Home to cancel. On the shop shelf use Y for a one-time catalog check. Trust changes and individual approvals still need a windowed desktop review.

A trusted shop can show **Review New Source…** on the same controller. **Check Preview…** only reads information. A move still needs explicit approval and switching an installed copy takes a second review. For a change of owner or a shop without trust, leave full screen and use a keyboard or mouse. Boot 3.0.3 uses an updated image. Keep a backup of your data before changing images.

Boot offers **Settings → System → System settings** to open the operator panel. Back returns to the console. A fresh Boot library defaults to full screen. Saved choices take precedence. These controls require the Boot host service.

Build and test the [channel helper](updates.md#shop-markers) on this machine, then run `npm run console -- --bundle official --channels BUILD_ID` with the digest it printed. For the sample build, omit `--bundle official` and [add a public shop](#add-a-public-shop). Select a free listing in Discover and choose **Review Installation…** in a normal window with no suspended game. Review the public sources before choosing **Check Source**. This shares the repository names with GitHub and checks the listing, declaration and file list. No account is used.

A trusted game has a short confirmation with **Cancel** selected. For an individually reviewed package, read the URL, owner and repository IDs, branch, commit, file count, access and policy. Scroll or use Page Up and Page Down for all fields. Check the trust box yourself to enable installation. Switching to controller input, losing focus or leaving the review cancels it. Game trust and controller approval cover installation only. Games declaring HTTPS still ask for [Internet access at launch](#game-internet-access). Files go into this Universal library. The host checks the accepted catalog and package again before [activation](updates.md#new-shop-exports).

**Pad installs** in Manage Shops is separate from game trust. Check the shop, then review the risk. A fresh permission has zero approved packages. Choose **Approve for Pad…** on an untrusted game or controller listing to approve this exact version for a later installation. **Revoke Approval** and **Revoke pad** work offline. A new catalog clears individual approvals.

For [controller input](controllers.md#device-build-and-limits), launch the console with both `--channels CHANNEL_ID` and `--controllers DEVICE_ID`. Choose **Install…** on a trusted game or an individually approved version. A recent checked declaration is required. If the listing says **Check preview first**, use **Check Preview…** in a normal window and return to the listing. An approved package can still fail verification if its source or the library changed.

In a window or full screen, release all controls. For an individual approval, press Details to read the source and press it again to return to Cancel. On the same controller press Right, release it and press A by itself. This contacts GitHub and installs only after verification. Back or Home on any controller cancels. You can also cancel by pressing any key, clicking, scrolling or disconnecting the initiating controller. Moving the pointer or releasing a key leaves the prompt open. Updates always need a separate review.

### Updating a Gallery package

After a [shop check](#gallery-checks), return to the original listing. **Review Update…** appears for an installed package with a different pin on the same source. Close any game first. Choose **Check Source** to verify the installed files and the new version. The review shows the versions, repository IDs, revisions, access, policy and file count. Scroll or use Page Up and Page Down. **Cancel** is selected first. A controller mapping or individually reviewed game always needs a fresh trust check on a windowed desktop. Only trusted games with a checked preview or review can offer **Update…** on a controller.

The version must increase. A new minimum can block an update while **Play** still opens the installed version. An edit, missing receipt or changed source can also prevent an update. The [previous files and receipts](updates.md#replacing-an-export) stay in a hidden recovery folder. In **Settings → Updates**, open the item and choose **Show Previous Copy** to select the most recent backup in your desktop file manager. This action only reveals the folder. Preserve the files and settings if an update fails. Close and reopen the console to apply a changed mapping to the controller service.

### Review a source change

If an older Game Gallery won’t refresh after a game moved, update the console first. Keep the shop, game and saves. [Refresh](#gallery-checks) the original shop. **Sources** in Manage Shops takes you to games marked **Source Change Pending**. You can play an existing copy, browse other games or postpone the decision. A background check never accepts a move.

1. Close any running game. Reconnect and choose **Review New Source** on the listing. Compare the shop, game, previous and proposed GitHub locations, folders, verified ownership, versions and Internet requirements. A message from the publisher explains the move when available.
2. With a trusted shop and the same verified owner throughout, you can review in full screen. Use **X** to read the details, including each step. Press **B** to cancel. The selection starts on Cancel. Release all controls, press Right, release it and confirm alone on the same controller.
3. For other owners, untrusted shops and listings with extra access requirements, use a keyboard or mouse in a normal window. Choose **Check Sources**, read the details and use the repository and commit links if helpful. Acknowledge the change and choose **Accept New Source**. After a loss of focus, start a fresh review if requested.

Acceptance changes the shop listing only. To replace an unedited, older game installed through this shop, choose **Change Update Source** separately. This switches future updates after a successful install. The [channel helper](updates.md#shop-markers) must be available. Copies from other shops, direct checkouts, forks and local projects stay independent. Additional access, controller profiles and system updates have their own reviews.

The game determines which saves it can read. Check its release notes and [back up progress](save-data.md) before changing versions. If a source can’t be verified, keep the files in place. Reconnect and refresh the original shop. If the declaration or history is still missing, ask the publisher to check it. A canceled review stays available next time.

If GitHub reports a request limit, keep the subscription and try the same step later. A large refresh can use much of the [anonymous request allowance](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) shared by people on the same network. A pending listing stays available for review. You can play the existing game while you wait.

### Gallery checks

Open **Discover → Manage Shops** in a normal window. Select the Game Gallery or another public shop and choose **Refresh**. Select **Check Now…** for one check or **Daily checks on Home** for recurring checks. Both begin with a list of public sources and **Cancel** selected. Scroll or use Page Up and Page Down to review the addresses. Only a keyboard or mouse can approve. The **Check Included Catalogs** command in the desktop menu stays offline.

GitHub receives the public repository names and revision requests. Universal uses anonymous requests to check the catalog, shop media and changed pins. A verified newer catalog becomes the offline copy. **Stop Checking**, leaving the panel or losing focus cancels an unfinished manual check. The last accepted catalog remains available if the next check fails.

The shelf shows the catalog version and when the last check succeeded. If a refresh fails, look for **Showing saved catalog**. During that session Discover hides the Gallery’s **Official** badge until a check succeeds, even if the catalog hasn’t changed. Canceling a check keeps the previous status. Your trust and install choices stay in place.

Daily checks start off for each shop. Enabling them starts a check now. Later attempts run on Home after a short delay, normally at least 24 hours apart. After a TeleOS version upgrade, an enabled shop can get one early check with the same approved sources. A new build of the same version won’t trigger it again. Turn them off here even when offline. Changed source lists pause the schedule until you turn it off and approve the new list. [The schedule](updates.md#game-gallery) is independent of game trust and Settings → Updates.

### Public previews

On an eligible public listing, use **Check Preview…** to review one public repository in a normal window. **About** shows the version. Open **Previews** for stills or **Dev log** for the saved text excerpt. Turn pages with the arrows, brackets or shoulder buttons. Reading it works offline. If the listing has no excerpt, an installed game can offer its own developer log instead.

**Refresh Preview…** repeats the check. Failing to fetch a new preview leaves any previous one available. The game never starts during a preview.

If a shop links to a repository without specifying a commit, an explicit preview checks its default branch or published release. **About** shows the last checked commit. The shop remembers the verified package ID, owner and repository even if the publisher later removes the card. Returning to the shelf keeps the same listing selected. Existing bookmarks still work.

One pass can check up to two shops, prioritizing checks due after an upgrade and then the oldest check, and refresh covers and descriptions for up to four featured listings in total. Unpinned listings, unresolved identities, screenshots and log excerpts wait for an explicit check on the listing. Only the cover may use a more recent revision than the listed game. See [preview storage and verification](updates.md#listing-previews).

### Developer sites

Some listings direct you to a developer for a purchase, age check or account. Check the HTTPS address on the listing and in About. In a normal window, select the developer action with a mouse or keyboard. The desktop confirmation repeats the destination and starts on **Cancel**. **Copy Address** copies only the displayed URL. **Open in Browser** sends a reviewed HTTPS page to your default browser. Some links are copy-only.

Opening a site may share browser cookies with that site. TeleOS takes no payment, account or age information and receives no callback. A visit never installs a game, grants GitHub access or authorizes a download. A changed local shop needs a fresh review.

### Add a local shop

Open **Discover → Manage Shops → Local folder** with a keyboard or mouse in a normal window. Select `TeleOS-Shop.xml` or, on Mac, the project folder. For an example, use `vendor/contract/fixtures/TeleOS-Shop.xml`. Check the source, publisher, ID, version and listing count in the desktop dialog. Cancel has focus first. Switching windows, changing display mode or navigating away during review cancels the pending change.

The console remembers the folder in `.local/console-v1/MyShops/Subscriptions/` and reads it again on launch. Local projects and public shops share a limit of 24 subscriptions, including the Gallery. Opening a full library with the official bundle leaves the Gallery out until there is room on a later launch. The Orbit sample is separate. Names and IDs can repeat across projects. Check the **Local project** label. Local projects have no automatic install permission.

On a local catalog, **Check Local Catalog** checks for changes. Choose that project in **Manage Shops** and use **Review files** to accept an eligible update. The [registration](resources.md#local-shop-records) keeps the last approved XML if the file is being edited. If required media or packages are missing, repair the files and review again. **Remove** forgets this subscription, including its notification history. It preserves bookmarks, project files, installed packages and saves.

### Installing a local package

In a normal window with no game open, choose a compatible game or controller in a local shop. Check whether the game requests Internet access. You can decide when you launch it. Choose **Review Installation…** with the keyboard or mouse. Check the title, publisher, version and ID. Cancel has focus first. Losing focus, changing display mode or using a pad ends that review. A new local copy always requires confirmation. Refresh the shop first if you see a saved catalog or if files changed during review.

Check the project before approving it. Games copy the whole visible package, including notices and files outside the playable site. Keep private files out of package folders. Only the reviewed runtime receives a game session. A profile review also checks the whole folder, then installs just the validated XML. A changed source, another package with the same ID, an unsupported minimum version or a missing expected game manifest can block an install. Repository and gated listings cannot be installed here.

Orbit Relay gets its own copy under `.local/console-v1/MyCartridges/`, with its notices. Orbit Pad copies only the validated `Controller.xml` under `MyControllers/`. It describes a fictional example device. Restart the optional controller service by reopening the console after adding a mapping. Both packages remain available when you omit `--orbit` on a later run. These operations never modify the shop, replace an existing game or profile, or modify another console.

The library remembers each approved local game independently of its shop. A changed runtime needs a separate review before a fresh launch. Existing suspended sessions keep their original files. Local shop copies have no replacement or repair flow. Installing through a filesystem without hard links is unsupported. A failed copy or interruption can leave an inactive folder. Preserve any files in it and inspect a private backup before attempting recovery. Refresh reports unrecognized or incomplete game folders. Controller Types lists skipped mappings.

### Play Stats

Play Stats opens to today if you have played, or to this month otherwise. Use arrows for days and weeks, brackets for months, T for today, Enter to cycle periods and I to change the game. Click a ranked game to focus on it, then click it again to show all games. Bars show each game's share of the selected period. The list includes played games you have removed. A renamed game keeps its history under its existing ID.

With a controller, use the D-pad or stick to move around the calendar. Press **A** to move to the totals on the right. **Left** and **Right** switch between Day, Month and All Time. Press **Down** or **A** to enter the game list, then **Up** and **Down** to scroll. Press **A** on a game to filter, then **A** again to clear the filter. **B** returns to the selected date. Press **B** again to leave Play Stats.

Tab and Shift+Tab move between the selected date, period buttons, ranked games and header controls. The calendar uses one tab stop. Press Enter or Space on a ranked game to show only its history. Page Up and Page Down scroll the list, moving focus with the page if you’re already on a game. Each game’s accessible name includes its time and share of the total. In the monthly view, a screen reader uses the calendar’s month heading. Day and All time keep their own headings above the totals.

With Orca, move between months with the bracket keys. Listen for the focused date, the game filter and the selected period’s total. In Browse mode, Orca may use **T** for table navigation. To jump to today from the selected date, press **Shift+Tab** four times through Next month, Previous month and Home (or Back) to **Today**, then press **Enter**.

From a game's details or All Games, open Play Stats for the total, number of days and first, last and most played dates. **View Calendar** opens the busiest day, choosing the later date in a tie. Back returns to the record.

The calendar splits sessions at local midnight. Recorded days stay fixed through time zone changes. Time includes a foreground game’s menus and excludes loading, Home, logs, inactive windows, native file dialogs and suspension. Time checkpoints run about every 20 seconds and on transitions.

### Update checks

To check package sources from a checkout, first [build and verify the update channel helper](updates.md#shop-markers). Run `npm run console -- --channels BUILD_ID` with that exact local build. Without it, including in a portable preview, Universal cannot distinguish a direct source from a moved shop export and skips these checks. Shop refresh and previews are separate.

Choose **Settings → Updates → Review updates** in a normal window. This list includes direct imports, shared copies with a declared public GitHub repository and public shop packages with a matching receipt, channel marker and accepted listing. Local Git checkouts remain under **Managed Locally**. Bundled packages update with the host. The console itself has no online update service.

- Choose **Check Now** for all eligible items or open an item and check just that one. Review the repository names with a mouse or keyboard. GitHub receives those names. Cancel has focus first. **Stop Checking** retains your previous reminders.
- **Automatic checks** starts off. Turning it on requires a separate review and starts a check. The same approved packages can be checked again after 24 hours while you are on Home. Changed installations and new sources need another review. Turn the setting off and on to revise the list.
- A shop package check here verifies the accepted catalog and reads the selected version’s declaration. It cannot adopt new catalog versions. Use [Manage Shops](#gallery-checks) to refresh the catalog separately. A changed catalog needs a fresh review for daily checks.
- Open an item to see its installed version, reminder policy, last verified branch and any required host upgrade. Review any change to Internet access before approving the update. **Copy Repository URL** uses the desktop clipboard. Hide a single update or mute future alerts for that item. You can always return here to see the status. When updates are available, Home shows a count next to the TeleOS name. Click it to open Updates without starting a check. Back returns to the Updates row in Settings.

To use your current GitHub CLI login for direct imports and updates, see [optional account access](updates.md#optional-account-access). This setting starts off each session. Shop checks and downloads from listings stay anonymous.

A direct import can use a private GitHub repository. The review shows **Private GitHub repository** before installation. Keep the files, library and any backups private. The current copy still works with access off. **Login required** means that checks skip this installation and updates are paused. Public sources can still be checked. Changing repository visibility blocks an update.

For an eligible shop offer, **Review & Install** opens the [source and package review](#updating-a-gallery-package). Close any game and let photo saves finish before installing.

If a new copy stopped installing, keep the folder, hidden files and settings together. In a window, close the game and choose **Settings → Updates → Review updates → Review Interrupted Installation**. For a managed copy use the same channel helper. Check the title, version and source when shown. Cancel leaves the copy inactive. **Finish Installation** checks the original files offline. A controller change takes effect after restart. Missing or changed files can prevent recovery. Back up the folder and settings before investigating.

If an exchange stopped before its receipt was saved, leave both folders in place. Launch with the same channel helper and choose **Settings → Updates → Review updates → Review Interrupted Update** in a normal window. Check the title, source and versions. Cancel has focus. **Restore Previous Version** puts the original back. If it is already in place, choose **Keep Current Version**. Universal keeps the unfinished update in its [recovery folder](updates.md#replacing-an-export). Restart after restoring a mapping to reload it. If the files or records no longer match, preserve the installation for manual inspection.

If you opened an external game by its local manifest, an eligible update can install a separate copy in MyCartridges. **Review & Install** checks the source, original files and exact update. Read the repository address and the change in update policy, if any. The confirmation starts on Cancel with the trust box clear. **Update Game** switches the library to the new copy. The game keeps its storage and the original project stays in place. Choose **Show Original Game Folder** to locate the previous project while its declaration still matches. Edits to that project no longer affect the installed game. Git checkouts and games you placed directly in MyCartridges stay under local management.

A game copied from a local shop or a controller mapping in MyControllers can also declare a public update source. The first update replaces the installed copy after a separate review. The game must still match its original registration. A controller folder must contain only `Controller.xml`. The original moves into recovery. Use **Show Previous Copy** to find it. Future checks follow the approved repository even if the new version lists a different address.

You can check with a game suspended. Playing or leaving the window cancels a pending check. Activation always needs a separate decision. An alert leaves the current game playable. The [metadata reader and policies](updates.md) preserve the reviewed source separately from installation permission. The smoke test uses simulated responses and a substitute clipboard. Without `--channels` the disposable test also uses a stand-in reader that cannot mark a folder.

### Desktop menus

Right-click a game cover on Home for its [context menu](https://www.electronjs.org/docs/latest/api/menu#menupopupoptions). Open **Game Details**, read the **Developer Log** when available, or choose **Mark as Unread** to restore the blue dot. The suspended game also offers **Close Game…** with Cancel selected first. Other covers leave that game alone. A menu expires when you leave the shelf or the game changes.

Use the [application menu](https://www.electronjs.org/docs/latest/api/menu#menusetapplicationmenumenu) on Mac or the console window menu on Windows and Linux. Game offers Home, Controllers, Discover, screenshots, Gallery, the current log, stats and close. Refresh checks the library or offline catalog, reindexes Gallery or reloads the log, depending on the current screen. About and Add Game are windowed desktop actions.

On Mac the [Dock menu](https://www.electronjs.org/docs/latest/api/dock#docksetmenumenu) offers Home, Resume when suspended, and up to six games in recent play order. The Launch menu provides those choices on Windows and Linux. Only library games appear. Native editing roles stay separate from the console's shortcut dispatcher. Installed menu behavior, focus recovery and OS shortcuts still need manual native checks. Hidden tests construct the menus and exercise callbacks without setting a desktop or Dock menu.

### Window and log controls

Switching away or minimizing a game suspends it. After returning, use Resume to continue. On a local Linux X11 desktop the window manager may restore the window without delivering a focus event to Electron. Universal refreshes the visible views. If focus is still missing, it can ask the system copy of `/usr/bin/xprop` for the active window ID. It only requests focus for Home or the current log after a match. It discards the ID and ignores a stale response. This check never runs on Wayland or remote display addresses. If the utility is missing or the desktop cannot confirm focus, click the console or switch away and back.

When the console requests full screen or windowed mode, it cancels pending reviews, dismisses Power and disables desktop controls. Even a suspended game sees full-screen restrictions during the switch. The host reconciles the result with the native window, including on refusal or after a 2.5-second timeout. Window-manager changes made outside the console take effect when the host receives the native event.

In a game, move the pointer to the top 80 pixels to reveal Home for two seconds. The same button appears briefly at launch with desktop controls. Its label follows the Home shortcut. The game fills the usable area below the window controls. TV scaling uses that area and the cartridge viewport width, from 1× to 4×.

On normal exit the interactive console saves the last [windowed rectangle](https://www.electronjs.org/docs/latest/api/base-window#wingetnormalbounds) in its own preferences. The menu is in place before Universal restores the frame, so its height is counted once. Universal saves no monitor names or identifiers. On launch, wake or [display changes](https://www.electronjs.org/docs/latest/api/screen#event-display-metrics-changed), it fits the window to the work area with the largest overlap. If none overlap, it centers on the primary screen. The minimum remains 850 × 510. Full screen and maximized windows stay under system control.

On Wayland, Universal leaves [window placement](https://www.electronjs.org/docs/latest/api/base-window#wingetbounds) to the desktop. Moving to a high-density display can mean less room for a window. If the current frame exceeds the reported work area, Universal asks to shrink it after the move. It uses the launch proportions and allows for the menu and frame. It leaves smaller windows alone. A desktop can decline the [size request](https://www.electronjs.org/docs/latest/api/browser-window#winsetsizewidth-height-animate). If controls are out of sight, use F11 or your desktop’s move and resize commands. See [the two-display check](targets.md#check-two-displays).

On Sway (`XDG_CURRENT_DESKTOP` includes `sway`), the title bar can end up outside a smaller work area. When a move requires a smaller window on Home or in a Developer Log, Universal asks Sway to place the focused window again.

During play, Universal requests this placement only when returning from full screen after losing the display in use. If another display has the same available dimensions, Universal leaves placement to Sway. A change in focus can suspend play. Select **Resume** to continue.

The hidden console check simulates a display removal during a file choice and changes the real window size. It checks the game document, resolution, Home control, audio mute state and TV scaling across suspension. A second renderer uses the ordinary interactive layout inside a hidden window. Its first script checks for 640 × 360 CSS pixels in a 960 × 540 view at 1.5×. Only the hidden test window is frameless. On Wayland the offscreen backing surface could otherwise include the parent title bar, adding 37 pixels to a Home capture. At each test size the check compares the Home viewport with the content area. It also compares the Home and Developer Log captures. A visible TV, actual wake, speaker routing, physical refresh rate and input latency still require hardware tests.

The console's Developer Log opens in a separate view. Press **F6** or **Shift+F6** to move between the document and its toolbar. Use **Tab** to reach a button and **Enter** to activate it. If a text field is active, tab out of it first.

Home closes the log. From All Games, a game’s stats or a shop listing, you return to that panel. From the game actions in All Games, Developer Log is selected again. From Game Details and other Home panels, you return to the shelf or shortcut. Resume returns to the suspended game. Back appears when the reader has history. Escape closes an open dialog first, then goes back or leaves the reader. X or Reload reopens the log from the reviewed cartridge snapshot. Left and Right or the shoulder buttons cycle through visible controls, including in a game log opened from a shop listing. Enter activates the selection. Up and Down scroll the page or an open dialog by 55% of the reader height. The direct play harness uses just the keyboard and document.

If the log fails to load, select **Try Again** or press **X**. **Game → Reload Developer Log** also retries. Universal closes the failed reader and opens a new one. A suspended game keeps its current version and play time. Choose **Resume** or **Play** to skip the log, or **Back** to return to the previous selection. If the project changed on disk, review the changed files before opening it again.

The log stays at normal size through 1440 display units. It scales with the width of the window up to 3× at 4320. The game's TV scaling setting is independent. `npm run play:smoke` uses a separate test page to measure the rendered width, pixel ratio and scroll distance. Compare visible type, toolbar size and the return to a suspended game on a desktop as well.

These controls use a separate [child view](https://www.electronjs.org/docs/latest/api/view#viewaddchildviewview-index). Game [pointer movement](https://www.electronjs.org/docs/latest/api/web-contents#event-before-mouse-event) can reveal the Home button. The host accepts actions only from its own toolbar document for the current view. Offscreen smoke checks set the expected toolbar viewport explicitly because the backing surface can span the parent window. Test the native title bar, pointer, focus and full-screen transitions on each real desktop.

### Game file controls

In a normal window, a game's own file input can request up to eight regular files totaling 8 MiB. Choose only files you intend to share with that game. It gets a snapshot with the selected name. A game can also offer a local asset or a file it generates, up to 8 MiB. Use a **new filename** outside the application's data folders. Cancel to keep the current state. The host never replaces an existing file, even if the system dialog offers to do so.

The development host accepts common data, text and media extensions for exports. Other suggested names fall back to `Game export.bin`. Links, hidden names, directories, automatic downloads and transfers during suspension or full screen are unavailable. The destination filesystem must support hard links. The host does not open the saved file. Native dialogs and file portals still need interactive testing on each desktop.

While a native file dialog is open, the console pauses time tracking and blocks shortcuts, controller input, screenshots and other file dialogs. A display transition or interruption cancels a pending choice. Controls must return to neutral before controller input resumes.

On Linux a native chooser can finish before the desktop returns focus. The console and standalone player keep the dialog active for up to 250 ms while waiting for the parent. They never request focus. Switching away, minimizing, entering full screen or closing the parent can invalidate the answer. On the X11 test desktop, choosing a manifest now leads to a separate review with Cancel selected. An in-game file input read a synthetic file. A new export matched byte for byte and the host refused to replace the original. Repeat these checks on a disposable desktop with local files before relying on a file portal.

### Keyboard & Mouse

Open **Settings → Keyboard & Mouse → Edit shortcuts**. Select any of the six actions and hold Ctrl (⌘ on Mac) with a letter, number, symbol or punctuation key. Escape cancels. Delete or Backspace clears. Left and right reach Clear and Reset. Up and down change rows. Restore All Defaults removes all overrides. Ctrl+Enter (⌘↩ on Mac) remains available for Home even after clearing its shortcut. Home also works from a game. Tab switches between cards and tools.

With a controller, press **B** to stop recording and keep the current shortcut selected. Press **Home** to leave Keyboard & Mouse and return to the shelf. Neither action changes the binding. If your controller has a mapped Capture button, you can take a screenshot of the shortcut panel without assigning or canceling a key.

Home follows the character you type. For example, on US Dvorak press **L** for Developer Log and **P** for Power. Use **[** and **]** to change pages even if those characters are on different keys. Arrows, Tab, Enter and Escape keep their usual roles. Input method composition stays with the focused text field.

Editing and common system commands are reserved. Conflicts leave assignments intact. Keyboard input passes through while editing in a game or log. Shortcut preferences are local to the Universal checkout. Recorded shortcuts store Shift separately for recognized punctuation pairs. Check accessibility, layout switching and system shortcuts on each real desktop.

## Gallery

Press **Ctrl+Shift+S** or **⇧⌘S** to capture the current TeleOS content. V opens Gallery from Home. Use arrows and brackets to browse, I to sort, Enter to view and H to hide controls. Press Enter in the viewer for filters. Use Left and Right to switch filters, I to toggle Before and After, and Enter to save a new copy when the preview is ready. The viewer shows the recorded version, capture time with its original offset and dimensions. With a controller, page with the shoulders, hide controls with Y and compare with X. Escape backs out one level. While a filter renders the last preview stays visible. Save a Copy stays disabled until the selected filter finishes and is also disabled while comparing. Copies keep their own IDs and reference their original and immediate parent.

If Refresh fails, Gallery keeps its last list and retries missing previews. You can still work with photos that the console can read and verify. Use **Ctrl+R** (⌘R on Mac) to scan the folder again. If a photo is unavailable, return to the grid and check that your MyPhotos folder is accessible.

Photos stay in `.local/console-v1/MyPhotos/`. Back up personal photos privately. In windowed desktop mode, select the folder button in the grid to [show MyPhotos](https://www.electronjs.org/docs/latest/api/shell#shellopenpathpath) in your file manager. This action takes no file name or path from the renderer. The host reads only direct, marked TeleOS PNGs in that folder. It uses [WebContents capture](https://www.electronjs.org/docs/latest/api/web-contents#contentscapturepagerect-opts) on a single owned view. It never records the desktop or enumerates other windows. Games cannot request captures or browse the photos. Before capturing Home, Universal waits for the same menu to render and discards the shot if the screen changes. Player, Test Controls and Change Order photos use fixed screen labels. Discover, device pairing, sensitive reviews, display transitions and inactive windows block capture. Leaving a protected screen starts a 300 ms delay. The receipt uses a separate click-through window on macOS, Windows and Linux X11. A Wayland compositor can take keyboard focus from the game when a popup opens. On Wayland the receipt, battery and player alerts use a separate sandboxed view inside the console. The alert moves to the opposite edge when the pointer reaches it. The console never forwards clicks from one document to another. Test touch and immediate taps on the intended device. The host [resizes the captured frame](https://www.electronjs.org/docs/latest/api/native-image#imageresizeoptions) after a successful write. A [one-way message](https://www.electronjs.org/docs/latest/api/web-contents#contentssendchannel-args) carries at most 174 × 104 pixels to the receipt. Dismissing the receipt clears the thumbnail. A failed write sends no image. If resizing fails after the save, a text confirmation still appears.

The [PNG reader](../src/photos/png.cjs) accepts non-interlaced 8-bit RGB and RGBA stills with the TeleOS Photo 1 comment, including the bounded Apple ImageIO XMP form. It checks [PNG chunks](https://www.w3.org/TR/png-3/), CRCs, identity and dimensions, then bounds raster inflation. The worker verifies a fresh temporary file before publishing it without replacement. This requires a local filesystem with hard-link support. Unsupported formats and duplicate IDs are skipped. The eight portable effects approximate the Mac Core Image filters. Confirm appearance and color handling on the actual displays. Reader captures join the current log and its toolbar. Game captures exclude the floating Home control.

The [portable filters](../src/photos/filters.cjs) run in a worker. Sepia, B&W, Twilight, Halftone, Neon Glow and Wireframe use [linear light](https://developer.apple.com/library/archive/documentation/GraphicsImaging/Conceptual/CoreImaging/ci_performance/ci_performance.html) and the [sRGB transfer functions](https://www.w3.org/TR/css-color-4/#predefined-sRGB). Wireframe measures each color channel across neighboring pixels before applying the two-color ramp. Pixel samples a grid centered on the image. Halftone uses a fixed screen origin and rotates the dot pattern by 0.53 radians. Sepia mixes a smooth tint fitted to a synthetic gray ramp with 8% of the original color. The largest visible color differences tend to occur in Instant and around saturated Neon Glow edges.

Neon Glow brightens a darkened base with sharp edges and a [blurred halo](../src/photos/bloom.cjs). In the Mac comparison, moving a thin line by one pixel changed the shape of its glow. We measured synthetic stripes at different positions and sizes. At the minimum radius, up to 432 pixels on the longer edge, two mirrored sets of weights reproduce the alternating samples. For larger pictures the filter adjusts a Gaussian blur according to the position of each sample.

At 1,152 pixels and above, only the halo uses a coarser grid. Each source pixel contributes to neighboring samples so a narrow edge between them can still cast a glow. The filter reconstructs the result in bands of up to 256 rows to limit memory use. The sharp edges keep the original resolution.

[Instant](../src/photos/instant.cjs) approximates the Mac filter with a base tint and two stages of smooth tone curves. We fitted them together by weighted least squares using synthetic images passed through the pinned PhotoStore. The inputs covered a 16 × 16 × 16 sRGB cube at steps of 17, a finer grid in the shadows and all 256 neutral grays. The fit gives extra weight to the corners and neutral grays. The regression tests include independent color ramps and images with partial transparency.

On first use, the worker evaluates these curves on a 25 × 25 × 25 grid. For each pixel it interpolates between the eight neighboring colors and clips the result to the byte range. The table occupies about 183 KiB per worker, independent of image size. No Mac framework, source image or downloaded color table is needed to run the filter.

The [synthetic color strip and grid](../tests/photo-filters.test.cjs) check sRGB output against samples rendered by the pinned Mac PhotoStore. Thumbnail reduction and Pixel weight sampled colors by opacity. Pixel also samples opacity with each block. Neon Glow blends the softened edges over the image, which can change opacity near a boundary. The other filters keep the original opacity. The source remains untouched.

## Compare filters across Universal desktops

On each target, use the same Universal revision and run the following command with its native Node runtime. No desktop session, camera or photo library is required.

```sh
node tests/photo-samples.cjs
```

The [sample generator](../tests/photo-samples.cjs) creates four opaque and four translucent images in memory. Its JSON report lists the runtime and SHA-256 hashes of row-ordered RGBA bytes, eight bits per channel. Compare the `opaque` and `translucent` arrays in order. Start with the sizes and `Original` hashes. Different inputs invalidate a filter comparison. If only one filter differs, use that image and filter to inspect the actual channels. A single rounding difference changes the hash.

These checks compare Universal renderers. Use the Mac comparison below to measure visible differences from PhotoStore. Neither check exercises display color management.

## Compare the Gallery with Mac PhotoStore

On a native Mac with Swift 6, use a clean export of the [pinned public source](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit). Set `$PUBLIC_MAC` to that verified public repository. Use a fresh input directory and keep its original notices. Reuse an unchanged export by running just the final command.

```sh
mkdir -p .local/inputs
mkdir .local/inputs/photos && git -C "$PUBLIC_MAC" archive fc3e814f16f52e65c06a2c87944fab8f150630aa -- LICENSE NOTICE Sources/CartridgeKit/Photo.swift Sources/CartridgeKit/PhotoStore.swift | tar -x -C .local/inputs/photos
node tests/mac-photos.cjs
```

The [test](../tests/mac-photos.cjs) verifies both source hashes, compiles a [small Swift program](../tests/PhotoCheck.swift) in disposable storage and generates four opaque and four translucent sRGB frames. Neither console app starts. Each store reads the other's images with TeleOS Photo 1 metadata. One game title combines accents and joined emoji and exceeds 128 Unicode code points while staying within 128 displayed characters. The round trip preserves the title. The test checks all six sort orders, skips an invalid file and traces copies made in both directions to the same original. It never takes a library path.

The report gives the mean and peak absolute difference per color channel on a 0–255 scale. Each comparison takes the larger visible difference over black or white and reports the peak alpha difference separately. The limits apply to these synthetic images only.

On Apple Silicon each filter processed 1,028,802 opaque pixels. Six filters differed by at most two steps. Neon Glow averaged 0.08 with a peak of 13. Instant averaged 1.07 with a peak of 11. Across 207,854 translucent test pixels, alpha differed by at most one step. Instant averaged 0.55 with a peak of 5. Neon Glow averaged 0.09 with a peak just under 3. Test other color profiles, screen captures, locale settings and displays separately.

## Controllers

Developers with the official bundle can try [Switch input](controllers.md#switch-input) for the two included Bluetooth profiles. This optional reader provides input only. Use standard gamepad handling for ordinary SDL vibration.

The [optional SDL helper](controllers.md) adds four player seats, Change Order, button and stick testing, reserved actions and ordinary dual rumble. The console works without it. Controller input is off by default. See the separate virtual test and explicit device opt-in before trying hardware.

**Settings → Controllers → Controller Types** lists the bundled and personal mappings. Choose **Import Controller…** from that list or directly from **Settings → Controllers** with a keyboard or mouse in a normal window. Choose **Choose Local…** or [**From GitHub…**](#add-from-github). The [profile review](controllers.md#personal-profiles) defaults to Cancel. Refresh repeats the scan and lists skipped profiles. Restart with the helper to apply changed aliases.

To pair a new controller, open **Settings → Controllers → Bluetooth Settings**. To manage a paired device from Home, choose **Controllers → Paired Controllers**. An [optional local helper](controllers.md#paired-controllers) can list paired Classic controllers here. Find Controllers waits up to 25 seconds for a device to join. A keyboard or mouse in a normal window is required to start a search or change a connection.

## Contrast and focus

Home responds to [increased contrast](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-contrast) and [forced system colors](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors). These modes hide decorative backgrounds and use solid borders or outlines for selection. Game art and the contents of photos stay visible. Cartridges control their own appearance. The smoke test simulates each preference within the Home view on the shelf, in Settings and on the Play Stats calendar. It leaves desktop settings alone.

## Power indicators

The interactive host checks [Electron power events](https://www.electronjs.org/docs/latest/api/power-monitor) and the [Battery Status API](https://www.w3.org/TR/battery-status/) in the trusted Home document. It refreshes at launch, wake, supported power changes and every ten seconds. A plug indicates external power and a bolt indicates charging. A discharging pack shows a meter in quarter steps with the reported percentage beside it. Some systems cannot distinguish an absent battery from a full one. Until there is evidence of a battery, Home omits the percentage. An unknown supply has no indicator. Verify estimates, charging limits, multiple batteries, UPS behavior and sleep on each real target.

The indicator turns amber at 15% and red below it while on battery. On Home the low battery reminder sits below the clock. During a discharge a lower percentage can trigger another warning. Connecting power resets the threshold.

When several batteries run low, controller warnings appear before the next computer warning. A discharging controller at one bar or less, or 10% or less for models that report a percentage, gets a single alert until it recovers or charges. The player number and lights identify the controller. The four seconds start when the alert appears. Moving between Home, a game and its Developer Log keeps the original dismissal time. The alert should leave keyboard focus where it was. The console rechecks queued readings before displaying them.

In Linux screen reader mode, listen for one announcement per warning, including the percentage or player number and what to plug in. Moving an active warning to another view should keep it silent. Check both Home and a running game with your screen reader.

The console check uses synthetic readings. With `--snapshot`, look for `hostAlert.png` at 14%. With the official profiles and [virtual controllers](controllers.md#native-development-test), also check `padAlert.png` and `playerHint.png` for Player 2 and two lavender lights. Verify real readings, window placement, focus and screen reader announcements on the target desktop.

On a Mac with the [validation sources](resources.md#compare-the-mac-validators), run `node tests/mac-power.cjs`. The [comparison](../tests/mac-power.cjs) checks 847 readings against Mac, including missing packs, multiple sources, rounding, inactive periods, recharging and 22 warnings. It also compares the bars, charging state and warning decision for all 256 Switch status bytes. The test supplies every reading itself. It needs no access to power services or controllers.

### Optional native reader

From the checkout, use a native C compiler to build the read-only helper. On Windows use `py -3` from a native Visual Studio tools shell. Replace `POWER_ID` with the full digest printed by the build.

```sh
python3 -I tools/power.py
node tools/check-power.cjs POWER_ID
npm run console:smoke -- --power POWER_ID
npm run console -- --power POWER_ID
```

The helper receives no arguments. The host checks its source, executable, target and private copy. With this option the console uses the native supply and internal pack instead of the browser estimate. It drops obsolete samples after a supply change or wake. A failed read hides the percentage. Smoke checks report only whether an internal level was available. The UI tests still use synthetic levels, including in screenshots. For a standalone test, [include the reader and use `--battery`](previews.md#include-managed-installs-or-a-battery-reader). Checkout build IDs stay in the checkout.

- On Windows [system battery status](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-system_power_status) is combined with [power capabilities](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-system_power_capabilities). An attached UPS or short-term battery suppresses the aggregate percentage.
- On Linux the reader uses the [power supply class](https://docs.kernel.org/power/power_supply_class.html) and its [attributes](https://www.kernel.org/doc/Documentation/ABI/testing/sysfs-class-power). It ignores device batteries and chooses the first available system pack by name. Without scope information it accepts battery names like `BAT0` and `CMB0`. Missing charge and uncertain supply stay hidden. On a Mac or Linux development host, `python3 -I tests/power_sources.py` compiles this backend against a disposable set of synthetic files.
- On macOS [IOKit power sources](https://developer.apple.com/documentation/iokit/iopowersources_h) supply the first present internal battery and the current source. A full battery on AC may show a level even when the browser cannot distinguish it from a desktop.

## Data and limits

The checkout launcher uses a marked `.local/console-v1/` and holds a single-writer lock while running. Preferences, local wishes and history use a small state file. Each game has a separate Chromium storage directory keyed by its stable cartridge ID. Reopening an unchanged ID can restore game-owned progress. The suspended document lasts only within a session. Close confirms before discarding it. A reader never inherits game or console storage. The host never looks for a TeleOS for Mac installation.

In a relocated desktop preview the same folders live under `TeleOS Universal Preview/console-v1/` in the current user's [application data directory](https://www.electronjs.org/docs/latest/api/app#appgetpathname). Copies of that preview on one account share this single-writer store. Keep the app and data in separate directories. There is no import from the checkout or from another product. An unrecognized folder stops startup. The preview's `--smoke` check uses a fresh temporary directory and skips the persistent store.

**Universal Saves** use a second location, `TeleOS Universal/Progress-v1/`, under your account's data directory. On Windows this is `%LOCALAPPDATA%`. Linux uses `$XDG_DATA_HOME` or `~/.local/share`. For voluntary Mac testing it is `~/Library/Application Support`. Each library has its own private catalog. Games cannot choose this path. A fresh checkout, a moved library or a changed data directory can open a different catalog. Use [Save Data](save-data.md) to export saves and the Gallery separately **before** moving, recreating or uninstalling a copy. Keep the closed library and game projects too. A new copy will not search for or merge old stores.

Preserve both locations when changing development builds. Never commit them, replace a lock, combine profiles, or run two writers against one directory. If the launcher refuses unexpected state, leave the files intact, close any other instance and inspect a private backup before attempting recovery. Smoke runs under `.local/tmp/` have their own marked store that is removed on exit.

Standard builds verify the [included Home media](resources.md#home-artwork-and-audio) and notices. Use `--plain` for a diagnostic landscape without Home audio. This early host supports individual reviewed packages. It has no bulk library importer or integrated console installer. A listed controller profile describes a bundled mapping. It provides no hardware verification. The development build remains version 0.0.0. Keep the current website and production installation path unchanged.

## Verification

Run the following on each [native target](targets.md) with its actual target ID. The last command also requires the separate Orbit export.

```sh
npm run console:smoke -- --bundle bench TARGET
npm run storage:smoke -- --bundle bench TARGET
npm run console:smoke -- --bundle official --snapshot TARGET
npm run storage:smoke -- --bundle official TARGET
npm run console:smoke -- --bundle official --orbit --snapshot TARGET
```

The hidden console test checks the live renderer, Home frame boundary, keyboard and pointer navigation, modal focus, four window shapes, menu state, first launch on Mac, cancellation, background loading, controller requests, statistics, a separate developer log, suspend, resume and confirmation before close or quit. A separate synthetic history exercises all eight library orders, rankings, a removed title and a session crossing into leap day.

The [Home accessibility check](../src/checks/accessibility.cjs) reads Chromium’s [accessibility tree](https://chromedevtools.github.io/devtools-protocol/tot/Accessibility/#method-getFullAXTree) through the [Electron debugger](https://www.electronjs.org/docs/latest/api/debugger) in the disposable Home view. It checks the selected game before play and on suspension, the active action, dialog titles, button names and the absence of the shelf behind panels. It also checks that unrelated refreshes leave live text alone. Verify announcements, navigation and system contrast settings with assistive software on each desktop separately.

The check captures six test frames, checks origin labels, verifies preview isolation, compares an effect and saves a copy. With the official selection the game enters a real flight, writes a checkpoint on suspension and returns to the existing document after Home. The theme check decodes the Home track with Electron output muted. The storage test reopens a synthetic record after a process restart.

With `--orbit` the same test installs both examples in the disposable library, checks the independent files, cancels stale approvals, handles a folder conflict and backs out of a switch from Discover. It also rejects a changed game while the previous one stays suspended. It solves Orbit Relay in six turns using keyboard events, opens the other game's log and switches back to check storage isolation.

Each console check also adds six disposable local projects with simulated dialog answers. It tests a change during review, a suspended update, the next fresh launch, removal, retained game storage and both ends of a scrolling shelf. A synthetic shop tests local registration, refresh, cancellation, edited package rejection and XML-only import. The test removes the shop, moves the source and plays the independent game copy. Real file-manager launches and picker dialogs still require separate desktop checks.

With `--channels`, the [repository check](../src/checks/repository.cjs) uses simulated public responses. It rejects a branch URL, cancels on a display change, imports a game and mapping, then updates the game without changing its display version. The replacement launches with the original test storage. A [shared project](../src/checks/shared-project.cjs) is updated separately. Its original files remain in place and the installed copy reads a score from the earlier local game. The [local shop update check](../src/checks/owned-updates.cjs) updates a game and a mapping and verifies the complete contents of both recovered copies. All three checks use a substitute file manager.

The final check uses Power Off on the suspended synthetic game. It verifies cancellation, the controller warning, a window close request, a stale confirmation after a display change, the status interval, ordered close and page-hide events, and window teardown. With virtual controllers it checks a manual reminder for all five attached connections. It sends no device power commands.

Inspect optional previews in a new ignored `.local/preview-*/` directory. Keep them private. The smoke checks never open an external link. They simulate background and display changes in a hidden window. Also verify visible window behavior, high DPI, audio, keyboard layouts, accessibility, sleep, display transitions and controller hardware before making a target claim. No native results transfer across targets.
