# Checking package updates

For the independent desktop console notice, see [TeleOS console updates](console-updates.md). That read-only check uses no package credentials, approvals or installation path.

These checks compare rules with the [pinned Mac implementation](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit/Updates). The tests substitute responses in memory. Checking metadata conveys no authority to update an installation.

```sh
node --test tests/update-history.test.cjs tests/releases.test.cjs tests/resolver.test.cjs tests/update.test.cjs tests/approvals.test.cjs tests/update-manifest.test.cjs tests/github.test.cjs
node --test tests/update-inventory.test.cjs tests/update-preferences.test.cjs tests/software.test.cjs tests/update-menu.test.cjs tests/check-invitation.test.cjs
node --test tests/gallery-revisions.test.cjs tests/gallery-refresh.test.cjs tests/gallery-store.test.cjs tests/catalog-checks.test.cjs
```

## Compare update rules on a Mac

Stage the [Mac validation sources](resources.md#compare-the-mac-validators) and run `node tests/mac-identity.cjs`. The [comparison](../tests/mac-identity.cjs) sends the same synthetic strings to [CartridgeKit](../tests/IdentityCheck.swift) and Universal without doing a network or Git operation. It checks 1,028 address cases, 156 branch names, 120 commit messages, 137 versions, 14,400 ordering comparisons and 2,466 tag and manifest pairs.

The first comparison exposed a difference at the edges of pasted addresses. Both readers accept Next Line and zero-width space as surrounding whitespace. A byte-order mark at the end is invalid. Internal whitespace, extra path components and credentials are still refused. An SSH address is only eligible when inspecting an existing clone.

## Optional account access

From a trusted developer checkout with a checked [channel helper](#shop-markers), supply the absolute paths of an independently installed GitHub CLI executable and its existing configuration directory. Use paths you control and trust. Never supply a program or configuration from a game, shop or downloaded project.

```sh
npm run console -- --channels BUILD_ID --github-cli "ABSOLUTE_GH_PROGRAM" "ABSOLUTE_GH_CONFIG_DIRECTORY"
```

Replace the two placeholders with local paths. The program must be named `gh` or `gh.exe` on Windows. The second argument is the directory normally selected by [GH_CONFIG_DIR](https://cli.github.com/manual/gh_help_environment). Do not supply a token. Sign in separately with [GitHub CLI](https://cli.github.com/manual/gh_auth_login) if necessary.

- In a normal window, choose **Settings → Updates → Review updates → GitHub CLI access**. Cancel has focus first. **Enable Access** checks the active github.com login. Access lasts until you turn it off or quit. Selecting the setting again during a lookup cancels it.
- Access covers direct imports and updates for public and private games and controllers. Each source review and each confirmed transfer uses a fresh lookup. Changing the access setting cancels an open review. It also covers their daily checks if separately enabled. Switching accounts in GitHub CLI changes which account the next lookup uses. Turn access off before switching. Review every source and use only an account you trust for these requests.
- A failed lookup stops the authenticated read. Turn access off to check anonymously again. Catalogs, shop previews and installations from listings always use anonymous requests. Approval lasts for the current session. Select the account separately in GitHub CLI.

A directly entered address can identify a private repository while account access is enabled. The check requires both the private flag and private visibility. A missing field, an internal repository or any later visibility change stops the operation. The installation review identifies the private source. Treat its files, receipts, history, backups, library and screenshots as private. The game still needs separate permission to use the Internet.

An installed private package is playable offline. Without account access, the host skips that source during manual and daily checks and disables update installation for it. A batch can still check the available public sources. No shop listing or unmarked project can adopt the private source. Only the initial direct review can select it.

The [host adapter](../src/host/github-cli.cjs) checks the selected program and directory identities before running the fixed [GitHub CLI token lookup](https://cli.github.com/manual/gh_auth_token) with a 20-second timeout and 4 KiB output limit. The CLI runs directly with a temporary home, prompts and update notices disabled, and no inherited token variables. The login can carry permissions beyond those Universal uses. The main process handles the reply for one operation, clears its output buffer and never writes the reply to settings or sends it to a renderer. It permits the authorization header only on the reviewed repository’s HTTPS GET requests to `api.github.com`. Ordinary JavaScript strings and HTTP internals cannot guarantee memory erasure. Use an account with minimal access.

The [adapter tests](../tests/github-cli.test.cjs) simulate the CLI and transport. Smoke and standalone builds have no login provider. Check real credential store behavior on each desktop with a dedicated test account before relying on it.

## Public metadata

The [reader](../src/updates/github.cjs) defaults to anonymous HTTPS GET requests to `api.github.com` for one reviewed public repository. It uses [REST API version 2026-03-10](https://docs.github.com/en/rest/about-the-rest-api/api-versions) to verify [repository details](https://docs.github.com/en/rest/repos/repos#get-a-repository), [references](https://docs.github.com/en/rest/git/refs#get-a-reference), [releases](https://docs.github.com/en/rest/releases/releases#list-releases), [annotated tags](https://docs.github.com/en/rest/git/tags#get-a-tag) and [ancestry](https://docs.github.com/en/rest/commits/commits#compare-two-commits). It reads the [raw manifest](https://docs.github.com/en/rest/repos/contents#get-repository-content) at the selected commit. A release link, redirect or different upstream in the XML cannot select another destination. The reader runs no Git commands. Optional account access is limited to direct package operations.

The maximum per package is 48 requests, 45 seconds and 12 MiB. Each request allows 12 seconds, with 512 KiB for a JSON response, 8 MiB for a game declaration or 64 KiB for a profile. Large releases, rate limits, changed identities and timeouts can leave a check incomplete. This reader handles root declarations. Console history still uses offline examples. Public shops use the separate snapshot reader below.

## Console reminders

[History](../src/updates/history.cjs) reads the final trailer block after a blank line. Exactly one case-sensitive `TeleOS-Update: quiet` line suppresses the reminder for that commit. Subjects, examples in ordinary text, duplicate directives, invalid keys and empty values remain visible. A generated comparison on Apple Silicon matched the pinned Swift parser on 28,000 messages, including line endings and combining marks.

For a verified console tip, follow first parents on at most four pages of 30 commits. Only the verified tip and returned parents can become request cursors. Never send a local-only commit to a service. A merge has its own message. A quiet chain that reaches the installed revision creates no reminder. A regular commit supplies the reminder revision, even when newer quiet commits follow it. The review target remains the actual tip. Stop on missing or inconsistent evidence. Inspect the reminder's package and source separately before using its version as a dismissal key.

## Package releases

The [release metadata reader](../src/updates/manifest.cjs) handles `cartridge.xml` and `Controller.xml` without running game code or fetching assets. It uses the same declaration parser as the local library. The manifest digest, ID, version, minimum host version, update policy and requested network mode are independent of the verified repository identity. A declared upstream cannot replace an installed source. A matching manifest by itself never permits a launch.

An initial comparison on Apple Silicon found two differences in 3,837 declarations. Both named a local entry `%20.html`, one offline and one with HTTPS access. The metadata reader now accepts that [literal local filename](resources.md#compare-cartridge-manifests). On a repeat run, [both readers](../reference/mac/README.md#run-the-recorded-mac-comparisons) agreed on all 3,834 synthetic cases and on the Comet Run, Orbit Relay and Orbit Pad manifests. Each source checks its own path rules before transfer or launch. Universal also checks more of the game structure during metadata review than the Mac release reader does.

The [repeatable comparison](../reference/mac/README.md#run-the-recorded-mac-comparisons) matched the pinned Swift reader on all 3,837 cases. The offline set includes 560 accepted and 3,274 rejected game and controller declarations. The separate `--bundled` run also checked Comet Run, Orbit Relay and Orbit Pad. The readers compared identity, title, display version, minimum console version, policy, network mode, manifest digest and declared repository.

[Release selection](../src/updates/releases.cjs) reads up to four pages of 30 releases, then tries at most six stable candidate names in descending numeric order. Skip drafts, prereleases and unpublished entries. Match tag and manifest with identical build suffixes even though suffixes do not affect precedence. Follow at most four tag annotations and require the final commit on the selected history. Check an existing approval for tag movement even when a newer tag is available. Check it again before activation. A curated pin can name an older published release on the same history.

A verified release name alone cannot establish repository, owner, branch, package identity, minimum host version or install consent. The console can display an offer. Any eventual activation needs fresh checks of the installed and proposed packages, a separate review and tested recovery.

## Existing installations

The [resolver](../src/updates/resolver.cjs) uses the installed declaration throughout review. Commit policy compares revisions, using the manifest digest before a shared copy has a revision. Version and release policies require higher precedence and use the normalized version as a dismissal key. Older manifests without a declared policy keep their commit comparison, or natural ordering for shared display labels, or a digest comparison if a label is missing. A synthetic comparison against CartridgeKit matched 28,000 offer and dismissal cases. Arbitrary Unicode legacy labels need further comparison across hosts.

The [offline decision tests](../tests/update.test.cjs) supply a fake repository service to the [source checks](../src/updates/check.cjs). They verify owner and repository numbers, the selected branch, package kind and ID. A shop update also needs the same shop and subdirectory, a forward revision, and a higher package version. A matching shared digest can establish a baseline without accepting a new version. Incompatible offers retain their minimum requirement. A separate recheck compares the installation and offer again. Neither an observation nor an offer is install consent.

The [inventory](../src/updates/inventory.cjs) reads only personal entries from the loaded library. It checks the manifest against the digest recorded during that read. For a local game it also checks the registration or local copy receipt. A Git marker prevents switching to the XML upstream. Direct checks require the [channel helper](#shop-markers) to verify that no shop marker is present, including before each lookup. Checkout origins are outside this path. The reader checks up to 32 MiB of declarations per scan.

The helper reads up to 16 directory handles at once on Linux and macOS or six paths on Windows. An unreadable marker leaves an entry out of the update list. Opening a review for multiple sources requests a fresh set of markers. The review stops if the folder changes during the scan or if a marker, registration or manifest no longer matches the selected entry. Approval and each network lookup still check the individual folder. After pulling a change to `native/channels.c`, rebuild and verify the [helper](#shop-markers) to get a matching build ID.

The Windows console keeps one read-only helper open so that checking a game library does not start a process for every folder. Each request verifies the helper, reads current NTFS markers and rechecks the directory identity. A missing or malformed reply stops the operation. The helper closes with the console. Creating markers, adopting projects and exchanging folders still use separate commands.

The [check coordinator](../src/updates/software.cjs) accepts a one-use review in a normal window. Game and controller checks start off. A [startup invitation](console.md#update-checks) can show the same exact source review. Only approving the visible list in a normal window authorizes those installation digests for a check now and daily on Home. Choosing Yes without a list enables the preference and waits for source review. Check Now can also check an individual package. The coordinator reads sources sequentially with a two-minute limit for the group. An interrupted check discards results. A completed check clears stale notices for unavailable sources. The same source must still match its observed owner, repository and branch.

[Shop inventory](../tests/shop-inventory.test.cjs) gives the installation receipt precedence over XML. A matching marker and the original accepted listing must still be present. Each daily approval is specific to that receipt, catalog and offered commit. The [reminder tests](../tests/shop-software.test.cjs) cover an unchanged pin, moves, cancellation, source changes and version locks. A batch verifies the accepted catalog once before checking changed pins. A changed catalog or missing reader cannot authorize a direct lookup. No check activates a new catalog or fetches game assets.

[Library preferences](../src/updates/preferences.cjs) store a notice pointer, observations, reminder keys, daily approvals and last check time in Universal’s own settings. The `TELEOS_OFFLINE=1` launch setting suppresses these requests for the session. A separate `packageChecks` preference holds an explicit choice or the last version deferred. It cannot grant access to any repository. A missing initialized record or failed checksum disables checks. Keep backups of the original settings. The checksum detects damage and provides no proof of identity. Universal reads no Mac preferences or legacy receipts. A moved library requires fresh consent for automatic checks.

Mute and single-version dismissal follow the package kind and ID within the library, including a shared copy’s first repository update. A change of source, files or receipt invalidates pending notices and source observations. The new installation needs separate permission for daily access. A preference saved by an earlier Universal build remains readable for the same source.

The [hidden desktop test](../src/checks/updates.cjs) checks two disposable installed packages while a game is suspended. It verifies cancellation, a minimum-version lock, the Home update count and its return path through Settings, separate dismissal and mute controls, and resume of the original game. The reader and clipboard are substitutes in this test. No real repository or installation changes.

## Individual controller approvals

The [offline policy](../src/updates/approvals.cjs) models a separate opt-in for one reviewed shop source. Its bounded preference rows contain only digests. Enabling starts empty. Forgetting clears approvals while retaining the opt-in. Removal clears both. A review resolves the listing from the accepted XML and binds the shop revision, catalog, package, exact repository identities, branch, subtree, version, policy, tag, network mode, manifest digest and staged payload digest. Controllers receive XML only.

The [permission store](../src/runtime/shop-permissions.cjs) binds these decisions to the library folder and its filesystem identity. Moving or copying the settings requires fresh permission. A new accepted catalog clears old item approvals in the same settings write, even if an item is no longer available to inspect. A saved row supports offline revocation. Only a freshly verified package can match the full grant.

The [tests](../tests/approvals.test.cjs) supply synthetic transport evidence. They simulate a fresh read and a final live controller check, including cancellation after approval is withdrawn. This path rejects updates, access gates and local projects. It is independent of trust for games. The [desktop review](../src/console/public-manager.cjs) uses the selected shop and a fresh public source check. It rejects stale controls and cancels on a change of focus, input mode or listing. The [hidden check](../src/checks/public-install.cjs) uses synthetic packages and a disposable library with the selected native marker helper.

## Public shop snapshots

The [read-only GitHub client](../src/updates/github.cjs) can also check a public default branch against a previously approved numeric owner, repository and exact branch name. It compares any selected package pin with the live branch and any earlier accepted revision. A recheck after loading must still see the same public identity and tip. The source review and the decision to contact a repository belong to the caller. A successful read grants no download or install permission for another package.

The [tree reader](../src/updates/git-tree.cjs) checks the [commit](https://docs.github.com/en/rest/git/commits#get-a-commit), [complete recursive tree](https://docs.github.com/en/rest/git/trees#get-a-tree) and [raw blobs](https://docs.github.com/en/rest/git/blobs#get-a-blob) without following returned URLs. It rebuilds directory object IDs, rejects case aliases and checks the exact name, ancestors, size and Git blob ID of each requested file. Git object IDs identify bytes within a repository. A badge or saved approval needs separate evidence.

A shop tree allows at most 4,096 entries and 64 MiB of regular files with a 16 MiB per-file ceiling. A listing lookup allows up to 30,000 tree entries. Read only declared files, up to 12 MiB per request. A single snapshot's overall budget is 48 requests, 48 MiB of responses and 90 seconds. Abort, quota, missing history, tree truncation, redirects or changed bytes invalidate the check. The tests use an injected transport and inert fixtures.

The [controller prompt](../src/console/package-consent.cjs) can display a checked declaration from a preview or a review in this session. That summary can reject a changed version. The actual grant needs a fresh source check, a matching individual approval or current game trust, and the [original controller](controllers.md#shop-confirmation-checks) connected through activation. A message from the foreground Home frame starts the arming interval after rendering. Each prompt has its own number. No message from Home can confirm a controller installation.

## Public subscriptions

[Add a shop](console.md#add-a-public-shop) with a public GitHub URL. The [reader](../src/updates/storefront.cjs) checks the default branch and catalog policy. A release requires a stable published tag. For an existing subscription the numeric owner and repository, branch, catalog ID and accepted history constrain later updates. A copied shop ID has no authority over another source. The official Gallery URL and repository number are reserved for the dedicated reader.

The [media reader](../src/updates/shop-media.cjs) requests declared artwork, music and folder descriptions. The tree can establish that an entry page or log exists without downloading the page. No linked repository is fetched on add. [Listing history](../src/updates/shop-history.cjs) retains the previous pin across withdrawals. A change needs a reviewed source and verification before acceptance. Missing evidence keeps the prior catalog in place.

[Subscriptions](../src/runtime/public-shops.cjs) keep separate digest-checked histories and catalog files in `MyShops/Cache/Repositories/`. An unreadable catalog can be checked again with an intact history. A missing history blocks repair. Removal withdraws game trust, pad permissions and the shop schedule in the settings write. It retires unshared catalog files with matching digests and preserves personal receipts and installs. The original source can resume package checks after a new review. A new subscription has its own identifier for daily permission, even when it uses the same URL and revision.

```sh
node --test tests/storefront.test.cjs tests/public-shops.test.cjs tests/public-shop-manager.test.cjs tests/shop-inventory.test.cjs
```

## Game Gallery

The [included catalog](../src/packages/gallery.cjs) has a reviewed origin, version, manifest and media set. Its host association comes from validated bytes in the official bundle. A new local shop cannot adopt it by copying a label, URL, XML or registration. The reader can reconstruct [earlier catalog XML](../reference/gallery-history-v1.json) only for an exact matching saved commit, shop identity, version and digest. Gallery 1.0 listings can open without their retired theme. An incomplete or corrupt registration cannot inherit the bundled listing approvals.

The [subscription record](../src/runtime/gallery-membership.cjs) distinguishes the original bundled default, an offline removal and a manually reviewed subscription. Manual addition checks that the public default branch still descends from the shipped commit. It requires the exact shipped manifest and artwork or a later free edition, then repeats the branch check before accepting. The cache includes the reviewed files even when they match the shipped edition. An unavailable manual cache never restores default trust. Removal keeps installed packages and clears the shop’s permissions. A failed settings write keeps the last selection intact.

```sh
node --test tests/gallery-membership.test.cjs tests/gallery-refresh.test.cjs tests/gallery-store.test.cjs tests/trust.test.cjs
```

[Catalog checks](../src/console/catalog-checks.cjs) require a separate desktop decision. An attempt has a two-minute ceiling. The [daily schedule](../src/updates/catalog-schedule.cjs) waits for at least 1.5 seconds at Home. It records a timestamp and a digest of the reviewed source list including numeric identities, package IDs, kinds and subdirectories. A changed list pauses repeat checks. The public catalog can introduce entries but it cannot authorize contact with their repositories. A pass checks up to two eligible shops, with up to four featured listings across those shops.

After a TeleOS version upgrade, a shop with matching daily consent can get one check before its usual 24 hours have passed. These checks take priority, then the oldest check comes first. A separate version stamp records the highest console version that tried the check. A saved opt-in from an older reader has no stamp and gets one early attempt. An offline attempt still counts. The stamp never enables a schedule or widens its source list. Turning off the schedule or removing the shop clears it.

The [refresh reader](../src/updates/gallery.cjs) checks the pinned branch, stable identities, forward history, a higher version, shop-owned media and each changed package pin. It offers earlier artwork and music to the snapshot reader by exact path. The reader checks the new tree, file size and Git blob ID before using any of those bytes. Missing or changed media needs a download. The manifest, move declarations and final identity check still come from the live revision. Equal versions cannot change the manifest or media. A newly listed pin needs a separate package check before use. The [cache](../src/runtime/gallery-store.cjs) publishes a complete snapshot to a fresh content-addressed file under `MyShops/Cache/Game Gallery/` before changing its reference in the settings. Reopening checks the whole digest and reconstructs the catalog and package history. A mismatch leaves unknown files alone. Keep this private library writable only by its owner. The cache assumes trusted host settings and offers no protection against another program that can rewrite them.

## Source moves and recovery

A shop can keep format 1 and add [TeleOS-Source-Moves.xml](resources.md#move-a-listed-game) beside its manifest. The [reader](../src/packages/source-moves.cjs) checks the same immutable tree, numeric identities, one forward chain per game and every current placement. A source change without matching evidence fails closed. A valid proposal can advance the catalog while the player still accepts the previous game source.

[Source history](../src/updates/source-history.cjs) keeps accepted identities, earlier approved sources, skipped proposals and pins observed while waiting. The original source must match what this subscription retained. Changed pins on a pending listing wait for manual review. Other listings use the usual checks. The Gallery stores its decision and evidence in marked settings separately from the immutable catalog cache. An exact prior or included catalog can reopen offline. If a later media snapshot is missing, a manual Refresh can rebuild the same accepted revision from GitHub. Check again for newer releases. Never remove settings or clear a cache to force a migration.

An earlier reader can save a destination before it understands the companion. When reopening that exact Gallery edition, the console checks the original catalog and media against its verified bundle. For an independent shop, recovery checks the accepted Git revision and reconstructs the original cache digest without the companion. The saved listings and pins must agree. This path cannot approve a different source.

A [live review](../src/runtime/source-review.cjs) verifies the shop and package identities, pins, applicable release tags, manifest, branch history within each repository and minimum console version. The destination can have an unrelated Git history. Only a trusted shop and an unchanged verified owner across all steps can offer controller confirmation. A prior per-version grant cannot authorize this choice. The player can [use a normal window](console.md#review-a-source-change) for a change of owner or an untrusted shop. A site or account requirement still restricts installation.

Only a second review can change an eligible installed game’s update channel. It verifies the previous receipt, marked original files and new package, then rechecks the decision before exchanging directories. The [recovery record](../src/updates/source-channel.cjs) binds both receipts and the reviewed declaration. An interrupted transaction uses the durable receipt to keep or recover the correct copy. Offline recovery cannot authorize a new source. Preserve both copies and the settings if either has changed. Existing [Universal Saves](save-data.md) and game-defined conversions retain their own rules.

## Listing previews

For a public subscription, an explicit check can establish missing package and numeric GitHub IDs. A listing without a commit uses the repository root and the [direct repository rules](../src/updates/repository.cjs) to select a branch tip or published release. It has a separate cache key and stays outside daily checks and pin approvals. The [history](../src/updates/shop-history.cjs) retains the verified IDs, branch, reviewed commit, declaration digest and optional tag independently of cached images. A changed branch or ID, a changed declaration at the same commit or a moved reviewed tag stops the check. The console stages both files before connecting them to the library in one settings write.

The [reader](../src/updates/preview.cjs) checks the identity and pin, the manifest, a published tag when required and the presence of the game entry and any declared log. A package icon belongs to its package folder. A shop override wins over developer artwork. A newer cover is eligible only from the checked default branch for the same package ID. Broken or unsupported art cannot replace a working cover. The shelf pass reads manifests and covers only. It skips recent cards and stops when Home loses focus.

An explicit check can also read up to eight stills. Curated shop files stay local. Repository screenshots use the repository root. Developer screenshots use the package root. The optional [log excerpt](../src/packages/preview-log.cjs) takes up to 4,000 characters of plain text from 128 KiB of UTF-8 HTML. It skips script and style contents and can omit text from malformed or unsupported markup.

The [preview store](../src/runtime/preview-store.cjs) retains up to 32 records totaling at most 96 MiB in `MyShops/Cache/Previews/`. It stores the declaration, preview images and optional text, never an executable entry page. Each record has its own digest in settings. Reopening checks the binding to that exact listing, pin and presentation before projecting media into Home. Previews cannot approve downloads, start a game or confer controller access.

```sh
node --test tests/preview-log.test.cjs tests/shop-preview.test.cjs tests/preview-store.test.cjs tests/preview-shelf.test.cjs
node --test tests/listing-identity.test.cjs tests/shop-history.test.cjs tests/public-shops.test.cjs
```

## Game export transport

The [snapshot reader](../src/updates/github.cjs) also has a separate file operation for games with a known public numeric identity and a reviewed commit. An anonymous game download combines the repository slug, the exact commit and an encoded file path from the checked Git tree. The fixed host is `raw.githubusercontent.com`. See GitHub's [repository contents response](https://docs.github.com/en/rest/repos/contents#get-repository-content) and [permanent links](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files). The reader never follows a returned URL.

Each response must match the expected size and Git blob ID. This operation has a separate budget of 256 requests and 48 MiB in total within the snapshot lifetime. The tree reader's 12 MiB single-file limit still applies. Metadata checks, controller reviews and preview refreshes never request a game export.

## Direct repository exports

With [optional account access](#optional-account-access), game downloads use the [Git blob API](https://docs.github.com/en/rest/git/blobs#get-a-blob) for the exact object in the reviewed tree. The API host, source, file count, lengths and Git object IDs are checked. The reader rejects redirects. The raw file host never receives a credential.

A [shared project](../src/runtime/shared-project.cjs) can enter the direct channel after a desktop decision. The source comes from a reviewed external game with no checkout or marker. The update must match the owner, repository, default branch, package ID, revision, version, policy, network request, minimum host version and any release tag observed in Settings. Selection uses the installed declaration, including legacy ordering. The host checks the original runtime assets again before switching the library reference. A single settings write retires that reference and records the receipt, new game registration and original folder location. A failed manifest link restores the original selection. An [interrupted activation](../tests/shared-project.test.cjs) leaves the original folder archived and the new copy unavailable until review. The tests use disposable projects. Power loss remains untested.

A [direct review](../src/updates/repository.cjs) starts with a selected GitHub URL and either a game or a controller. The initial review reads the default branch, verifies the root declaration and uses that revision unless the package follows published releases. In that case the highest eligible stable tag must agree with the head on identity and release policy. Review binds the branch tip, exact commit, numeric owner and repository, declaration, manifest and complete export. Controllers get only `Controller.xml`. Games use the same offline, file and size checks as a shop export.

An [unpinned recommendation](console.md#installing-a-repository-recommendation) uses this direct channel. The host additionally checks the active shop and requires the same source, branch, numeric IDs, package ID, commit, declaration digest and tag as the selected preview. A trusted game can shorten the confirmation while that shop is active. It leaves no approval on the installed copy. Individual approval and pinned updates remain unavailable on this channel.

[Approval](../src/updates/public-package.cjs) is separate from shop trust and per-listing decisions. The reader repeats the selection for transfer and verifies the source after staging. A new default branch cannot redirect a later update. The installed policy decides eligibility until activation. The next declaration can change the policy only after review. A direct export also requires forward history, including when a commit changes without a new version label.

Receipt format 3 stores public direct and shop installations. Adding a private source uses format 4 so an old reader cannot overlook the login requirement. The original receipt keys stay stable. Only a private direct source can carry the additional visibility field. Do not open a format 4 development library with an older host. The launch registration for a direct game includes the receipt digest and no listing or shop. Inventory requires the matching channel, version, source, marker and manifest. The [exchange checks](../tests/replace-export.test.cjs) cover both channels, the original game storage, prior mappings and recovery after a failed registry write. These operations stay in the selected development library. They never adopt a separate checkout or an older console installation.

## Shop markers

### Normal desktop setup

Run `npm run console` in a trusted Windows or Linux checkout. The [launcher](../tools/standard-channels.cjs) prepares a channel helper before opening the console. A channel tells Universal whether a package follows a shop, a direct import or its own declared repository. A missing, conflicting or unreadable **required** marker prevents checking that source. Neither the helper nor trust in a shop enables daily checks.

- On the matching OS and CPU the [build step](../tools/standard_channels.py) tries the system C compiler on Linux or a configured MSVC Developer Prompt on Windows. It builds the current `native/channels.c`, checks the target, binary and source and uses only that build ID. Earlier helper directories are never searched. No toolchain is downloaded.
- Without a suitable compiler, the launcher uses its existing Python interpreter to run the [read-only checker](../native/read_channels.py) in isolation. **Checks only** appears under **Settings → Updates → Review updates**. Game and controller checks work with the same source review. Installing from GitHub, exchanging a package or finishing an interrupted managed install or exchange requires the native build. A launch without either verified helper leaves package checks unavailable. TeleOS checks and local play stay independent.
- Use `npm run console -- --no-channels` for a minimal session. An explicit `--channels BUILD_ID` still selects just that checked build and rejects an invalid ID. Profile previews, game-only runs, automated smoke checks and unofficial Mac development retain their existing helper choices. GitHub CLI access still requires the explicit developer options above.
- [Standalone builds](previews.md#include-managed-installs-or-a-battery-reader) use only packaged helpers. Boot builds and starts its own verified helper. A guest never needs Python or a compiler for this step.

### Native helper and storage

The [channel helper](../native/channels.c) uses only OS APIs and a C11 compiler. It runs as the current user. It reads a channel, creates a new empty marker in a fresh empty staging directory or exchanges two marked folders. It accepts no package bytes, scripts or network addresses. The [host](../src/host/channels.cjs) checks the helper against the exact selected local build, rejects links and verifies the directory identities again after use.

On macOS it uses the same `com.someoneintexas.TeleOS.shop-pin` [extended attribute](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/setxattr.2.html) as TeleOS for Mac. On Linux it uses the [user namespace](https://man7.org/linux/man-pages/man2/setxattr.2.html) with the same suffix. The host passes an open directory descriptor. On Windows the proposed equivalent is an empty NTFS [named data stream](https://learn.microsoft.com/en-us/windows/win32/fileio/file-streams) on the directory. A nonempty marker, an unsupported volume or an unreadable channel is an error. A marker prevents changing channels. It cannot supply a missing receipt. A copy or archive that loses directory metadata can strip a marker. Preserve receipts and original folders.

The helper reserves a separate empty `org.teleos.universal.repository` marker for Universal-managed direct imports. It follows the same rules on each platform. An ordinary local folder has neither marker. The native helper rejects a conflicting pair, a nonempty value or an ordinary exchange between different channels. A repository marker also blocks a later checkout from taking over that installation. These markers belong only to the selected Universal library. Universal does not mark existing installations or worktrees.

Two separate operations support the first update of a shared copy in that library. Adoption requires an unmarked original and a new repository export. Only the reverse combination can undo adoption. Neither operation accepts a shop pin, a checkout or two identical channels. The original directory and its marker state move together.

From Universal, with a native C compiler, build locally and test on a disposable folder. Use the matching MSVC Developer Prompt and `py -3` on Windows. Replace BUILD_ID with the exact digest printed by the first command.

```sh
python3 -I tools/channels.py
node tools/check-channels.cjs BUILD_ID
node tests/replace-export.test.cjs --channels BUILD_ID
npm run console:smoke -- --channels BUILD_ID
```

After these checks, `npm run console -- --channels BUILD_ID` selects the same build explicitly. For a standalone test, [check the packaged helper](previews.md#include-managed-installs-or-a-battery-reader). It works with the preview library and leaves other installations alone.

Run `node --test tests/standard-channels.test.cjs tests/channels.test.cjs tests/portable-helpers.test.cjs` to exercise automatic selection, read-only markers, invalid builds, stream failures and packaged activation with offline fixtures. Recheck on native NTFS and Linux filesystems before release.

The test covers exclusive creation, link rejection, keeping an unrelated file, moving the folder on the same volume and a fresh folder with the old name. It attempts all nine pairs of channels with each of the three operations, including a stale directory identity and a checkout. It verifies the results and reverses each successful swap. Repeat on both CPU architectures for each target OS. Windows and Linux stream or attribute behavior still requires native results.

An exchange needs the same name in the personal library and its hidden recovery directory. On macOS and Linux, the host passes four directory descriptors and requires filesystem support for [RENAME_SWAP](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/man/man2/rename.2) or [RENAME_EXCHANGE](https://man7.org/linux/man-pages/man2/rename.2.html). The Windows implementation uses three [MoveFileExW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw) calls without replacement. An interrupted Windows move may leave a `.previous` folder in recovery. Preserve the entire directory. This requires an owner-controlled library and exclusive use during replacement.

The helper accepts one repair step for a verified pair. It can move `.previous` to the missing live or backup name beside its counterpart. It repeats the channel checks, rejects checkouts and leaves occupied names alone. Windows uses the same move without replacement. On macOS and Linux the corresponding flags are [RENAME_EXCL](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/man/man2/rename.2) and [RENAME_NOREPLACE](https://man7.org/linux/man-pages/man2/rename.2.html). The helper test tries both missing names for every marker pair and operation. Repeat on a real NTFS volume to assess Windows behavior.

The [exchange tests](../tests/replace-export.test.cjs) use synthetic game and controller sources and a temporary library. The explicit helper command exercises the actual filesystem. The ordinary test suite uses a substitute. Each test verifies reopening after success or failure. They inject a failed settings write, a late error after a successful swap, an unmarked copy and extra files. The native suite also [reopens a disposable library](../tests/exchange-restart.cjs) after a separate [Node process](../tests/exchange-child.cjs) exits without cleanup. It stops a first install after reservation, after linking the manifest, after removing its staging name and after completion. For a replacement it stops before movement, after each of the first two Windows rename steps, after a native exchange and after the final settings write. Both sets use a game and a mapping. The two intermediate Windows layouts use ordinary renames on the test volume. This checks process interruption only. Repeat on native Windows and Linux filesystems and test power loss separately. Do not use a personal installation for these checks.

## Public shop folders

A [folder listing](../src/updates/listing.cjs) resolves inside its shop at the accepted commit. The source review compares the live catalog and checks that the accepted revision is still on the selected public branch. The reader checks the shop XML and folder declaration against their accepted digests and prepares a file list. It never uses the package’s own upstream to select files. A game can request up to 256 visible files and 48 MiB within the approved folder. The per-file limit is 12 MiB. Hidden entries are omitted. A mapping gets only its validated XML.

[Confirmation](../src/console/public-manager.cjs) requires a fresh tree and declaration. A trusted game can use the controller prompt. Game launches require their own [Internet decision](console.md#game-internet-access) when declared. Folder packages do not qualify for individual pinned approvals. [Activation](../src/runtime/public-install.cjs) checks the live shop again after staging, reserves a game registration, then publishes the declaration. No pinned or direct repository receipt is created. A failed publication rolls back the reservation. A crash may still leave incomplete files for inspection.

```sh
node --test tests/folder-package.test.cjs tests/folder-install.test.cjs tests/personal-install.test.cjs
```

## New shop exports

The [package reader](../src/updates/public-package.cjs) first computes a plan from the public pin, XML, tag when required and complete file listing. The plan contains an ordered digest of names, Git object IDs, modes and sizes. A new export requires explicit confirmation, another matching source check, all file bytes and a final identity check. The controller path permits only a validated mapping in `Controller.xml`. It cannot fetch or run an installer. The game path accepts offline and HTTPS declarations with supported portable resources and documentation. Internet permission is never stored in a receipt. Hidden working files are excluded. Unsupported visible files stop the export.

The [installer](../src/runtime/public-install.cjs) accepts one original checked download. It reserves a new directory, checks conflicts with both libraries, marks the empty directory and keeps the manifest separate. A worker verifies the game as a complete visible tree and again as a runnable cartridge. Before activation, the host checks the original catalog, focus, consent, marker, destination, controller conflicts and settings. It reserves the [shop receipt](../src/updates/receipts.cjs), Home registration and [activation record](../src/runtime/new-copy.cjs) in one settings write, then publishes the manifest with an exclusive hard link. A publication conflict rolls back the reservation. Cleanup preserves unexpected files.

The same record protects new folder exports and local shop game registrations. It binds this library, destination, staged manifest, channel and registration to their checked identities. Interrupted copies stay unavailable on Home. [Failure checks](../tests/publication.test.cjs) cover the staging name, both hard links and the final name, including a failed rollback and a settings failure. Back up both files and settings before recovery. Files staged before a reservation have no ownership record and may need manual inspection.

[Review in Settings](../src/runtime/resume-install.cjs) checks the library, channel, selected registration, IDs, directory identities and exact manifest. It reads the complete game tree or the single mapping. Only this check can accept a manifest with two names. Both must point to the recorded file with no further links. The player must confirm the same files again to finish. The host can add a missing final name exclusively, remove the verified staging name, or acknowledge an already completed link. A change during the review stops it. Conflicting files stay in place. No catalog access, network permission, new pin, project edit or save move is part of recovery.

The [desktop check](../src/checks/public-install.cjs) interrupts a first game and mapping after linking. It verifies the source, default Cancel action, expired actions, controller dismissal, no new transfer and return to Home. This recovery applies to Universal reservations only. Older folders without a record require inspection.

The receipt retains the checked numeric owner and repository, branch, commit, subdirectory, version, policy, exact shop and listing, manifest, approved payload and local content digest. The inventory keeps this channel separate even when the package declares a different upstream. A missing receipt prevents automatic fallback while a game can still launch against its intact Home registration and unchanged runtime files.

## Replacing an export

When reviewing a changed pin, the [source checks](../src/updates/listing.cjs) require a later numeric version in the same shop, listing, repository and folder. The prior commit must be an ancestor of the new one on the same public default branch. Any previously accepted tag must still resolve to its original commit. If either declaration uses release policy, the incoming version needs its own published tag, including when leaving release policy. [Update reviews](../tests/upgrade.test.cjs) cannot issue individual controller grants or authorize a first install.

The [installed copy check](../src/runtime/verified-copy.cjs) requires the active library view, receipt, marker and complete unmodified export. Hidden files and local edits stop replacement. The [replacement](../src/runtime/replace-export.cjs) prepares a second marked folder under a unique `.teleos-recovery-…` directory, retains both versions’ receipts in `.receipts.json` and exchanges only after source and consent checks. It verifies both results before saving the new registration. A failed write triggers a reverse exchange if the original folders can still be identified. This operation never moves browser storage.

Universal reads both original receipts and receipts with a recovery index. A successful replacement records the relative recovery folder name, prior version, digests of both states and the metadata digest with the installation in one settings write. The [desktop reveal](../src/runtime/recovery.cjs) verifies the folder, metadata, channel marker and original manifest. It checks the complete tree for a game and requires exactly one XML file for a mapping. It never opens a game, restores files or sends a path to Home. Only the most recent successful replacement is indexed. Older backups stay on disk.

The [first repository update](../tests/owned-update.cjs) can start from a registered, unmarked shop folder game or a personal folder containing only `Controller.xml`. A loose game in MyCartridges remains under local management. The host verifies the full game tree against the original local registration, or checks the exact mapping and any conflicts. The previous folder moves into recovery with no marker. Version 2 of the recovery note records the old local declaration, file digests and any comparison revision separately from the new repository receipt. It never treats an observed revision as the prior installation. Later updates use the ordinary repository exchange. Cancel, a failed settings write and a late exchange error are tested on disposable copies.

Before exchanging folders, the host saves an [interruption record](../src/updates/exchange-journal.cjs) with the library identity, directory identities, relative recovery name and digest of the recovery note. A successful update clears it in the same settings write as the new receipt. A failed update clears it after verifying the original folder was restored. If either operation stops, the next launch withholds that game or mapping and blocks further package replacements. This record applies only to new Universal exchanges. Earlier settings without a pending exchange remain readable.

The [restoration check](../src/runtime/restore-export.cjs) only offers the version that owns the original receipt or local registration. It verifies the saved note, both directories, their contents and markers, the current registration and any conflicting IDs. A review is single-use. It cannot activate the candidate, grant access or change the update source. If a three-step move stopped with a folder named `.previous`, recovery requires exactly one vacant name and both expected folder identities. The helper fills only that vacancy. The host verifies both folders again before deciding whether to reverse the exchange. A lost response or failed settings write requires another check of the actual folder positions. Both versions stay available on disk.

A process crash, hardware failure or concurrent edit can leave the folders and settings out of sync. Keep the entire recovery directory, the active package and a private copy of the settings. Compare the manifests and receipts before making any repair. Never discard a recovery copy just because the package appears on Home.

```sh
node --test tests/public-package.test.cjs tests/public-install.test.cjs tests/install.test.cjs tests/channels.test.cjs
node --test tests/upgrade.test.cjs tests/verified-copy.test.cjs tests/replace-export.test.cjs
```

## Offline Git checkout checks

`npm run checkout:smoke -- /absolute/path/to/git` requires an absolute path to a trusted Git executable. Use the executable for the native platform, for example `/usr/bin/git` on a Mac with the developer tools. The test makes its own repositories inside ignored Universal scratch space. It never accepts an existing project, fetches objects, runs hooks, signs a commit or contacts a remote. Append `--channels CHANNEL_ID` to exercise the [native marker helper](#shop-markers) instead of the in-memory test service. Git is optional for the player.

The [checkout reader](../src/updates/checkout.cjs) is a separate developer component. The desktop still directs checkout owners to **Managed Locally**. An approved caller must already know the GitHub source, branch, installed commit and target commit. These checks cannot establish the authenticity of a remote or authorize any activation.

Each Git process gets its own temporary home beneath an empty scratch directory. Rosetta for Linux can create empty cache directories there even for a version check. Cleanup removes only the expected empty directories. Files, links, other entries or a changed scratch folder interrupt the check and require manual review.

The reader starts with isolated [Git configuration](https://git-scm.com/docs/git-config) and examines metadata before entering the repository. It checks the exact root, SSH or HTTPS origin and push URL, branch, tracking tip, clean status, [index flags and stages](https://git-scm.com/docs/git-ls-files), forward ancestry and actual file bytes. The [tree checks](../src/updates/checkout-tree.cjs) require regular files and portable names. They reject submodules, custom conversion rules and case or Unicode aliases. Local edits, conflicting ignored directories, sparse or linked storage, unfinished operations, unreviewed forks and custom Git settings need manual review.

For a game update the reader also checks the proposed [entry, developer log and cover](../src/packages/cartridge.cjs). It reads the exact objects named by the new commit, checks their lengths and Git object IDs and applies local [project path and size limits](../src/packages/project.cjs). A file on the current branch cannot stand in for a missing file on the target. A valid update can repair a missing page in the old version. This checks required inputs only. It does not run the game or test references inside HTML and scripts.

Use a full clone and a recent Git supporting `--no-lazy-fetch`. Other tools can change a checkout during inspection. Keep the checkout under one trusted owner's control and close concurrent editors and Git clients before any update. Never use this check to grant a web game or listing access to Git.

The [disposable test](../tests/checkouts.cjs) exercises the final local step for a direct checkout. A host must verify the remote and package separately. Activation accepts only the original single-use review for an eligible offline game or mapping. The check repeats before and after confirmation. A shop marker, changed source, incompatible version or release policy blocks this step. No console or shop update uses it.

A [reference transaction](https://git-scm.com/docs/git-update-ref) verifies both branch tips and saves the old commit under `refs/teleos/previous` and a recovery reference named for that commit. Only then can Git [fast-forward](https://git-scm.com/docs/git-merge) to the reviewed commit with ignored-file replacement disabled. Cancellation after saving the reference preserves the old branch. A failure during Git's worktree update needs manual inspection. Universal never resets a checkout or deletes recovery references.

## Player checkouts

The [agent agreement](../player/AGENTS.md.in), [zero default](../player/Settings/Contributor.conf) and [local exclusions](../player/ignore.in) describe a **player source checkout**. The exclusions apply at its Git root. The [Universal source agreement](../AGENTS.md#protect-this-checkout) uses the same confirmation and an independent, default-off setting in this checkout. No override travels in an update. Running the console from source does not create a player checkout. A personal library does not need a Git root. Keep a separate repository inside each project that needs version control.

The [read-only review](../tools/player-access.cjs) needs an independently selected Git executable, empty scratch directory, absolute checkout root, full revision, branch and canonical HTTPS GitHub address. It checks the origin and tracking configuration, committed and staged default and local override separately. It leaves all files intact. It returns an absent override on ambiguity. Only an explicit companion review can return the optional literal path, which remains private. There is no path lookup, shell expansion or grant of write access.

An agent must still follow the player's request and the agreement. No file establishes consent. The console never loads these settings. Never ship an override or let normal setup, a game request or an update enable source edits. The [checkout smoke test](../tests/checkouts.cjs) exercises invalid values, changed defaults, staged and committed overrides, file and directory aliases and a literal website path in synthetic repositories.
