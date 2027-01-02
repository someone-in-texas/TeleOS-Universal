# TeleOS updates on Universal

Open **Settings → System → TeleOS updates** to see the installed version and build, the last successful check and **How to update**. If you’re at a TV, type **teleos.games/update-help** on a phone. You can also read the [update guide on GitHub](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/UPDATE.md). Keep a backup of your saves and a separate export of your Gallery.

## Choose what to check

**Settings → Updates → Review updates** shows the two desktop preferences together.

| Setting | New installation | What it does |
| --- | --- | --- |
| **TeleOS checks** | On for eligible copies | Looks for a public Universal release on GitHub. Turn it off here or in **System → TeleOS updates**. Use **Check now** in System for a single check. |
| **Game and controller checks** | Off | Checks the approved game and controller sources on Home. **Check Now** in Review updates is for these packages. [Source review](console.md#update-checks) is required. |

On upgrade, an existing choice takes precedence over a default. With no previous choice, the desktop asks about game and controller checks on first launch. **Yes** approves the sources shown in a normal window. Without eligible sources, or when using a controller or full screen, it remembers the preference and waits for **Review sources**. **Not now** or Back waits for a newer TeleOS version. **No** explains where to change the setting and stops future invitations.

On Windows and Linux, the usual `npm run console` prepares the [channel helper](updates.md#shop-markers) for game and controller checks. It verifies whether each installed copy follows a shop or a direct repository. **Checks only** means this copy can check updates but needs the native helper before an installation from GitHub. TeleOS checks work independently.

Checking never installs updates, downloads a console package, runs a Git update, restarts, changes an account or converts a library. Shop refreshes, GitHub CLI access, the initial starter game and host OS updates have separate controls.

## When a release is available

- Open the TeleOS badge on Home or go to **System → TeleOS updates**. With a keyboard, press Up from a game. With a controller, move up to the top bar. Choose **What’s new**, **How to update** or **Later**. Later hides this build on Home across restarts. Settings still shows the offer.
- B or Escape returns to the previous choice. If the initiating controller disconnects, the open review closes. You can read the guide address in full screen. Opening the guide or release notes in your browser requires a deliberate choice with a keyboard or mouse in a window.
- If offline, check the time of the last success. A recent local result may still be visible. Reconnect and choose **Check now**. A failed verification hides the offer and never reports that the console is current.

## Eligibility and privacy

The [local check](../src/host/notice-source.cjs) requires the official desktop layout and a clean, full checkout on `main` at the tracked `origin/main` revision. Both Git addresses must identify [TeleOS Universal](https://github.com/someone-in-texas/TeleOS-Universal). The committed version and build must match the running copy. Eligible targets are Windows and Linux on x64 and ARM64.

Missing or incompatible system Git, custom configuration, local edits, forks, development branches, custom bundles, relocated packages and unknown sources can require manual guidance. Universal development on macOS has no desktop notice channel. The [official Mac edition](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/main/docs/UPDATES.md) has its own update check. [Boot sessions](https://github.com/someone-in-texas/TeleOS-Boot/blob/main/docs/updates.md) use their own image, trust and recovery rules. Both the keyboard and devices images start Universal with a bundled helper for games and controllers. A compatible signed console update keeps that helper. Replacing the helper itself requires a new image.

The [reader](../src/updates/github.cjs) contacts `api.github.com` over HTTPS without login, cookies or redirects. GitHub sees the connecting IP address, time, normal connection metadata, the public repository and public names and revisions returned by GitHub. Requests contain no installed revision, local branch, device ID, library path, game list, account, local version or CPU. A separate browser visit uses your browser’s own settings. `TELEOS_OFFLINE=1` prevents console notice requests and package checks for that session. You can still review sources to enable future checks when you launch online.

## Timing and storage

The [scheduler](../src/updates/console-notices.cjs) checks at launch if due, even if a game starts immediately. A pending launch check can wait for connectivity. Later checks wait for idle Home. They share one request and a 24-hour interval from the last verified success, including manual checks. Failures retry after 5, 10, 20, 40 and then 60 minutes when eligible. A GitHub rate limit waits an hour. Turning the switch off cancels pending automatic work. Turning it back on explains the request before confirmation.

Only Home and Settings display results. The check never opens a window during play or takes focus from a review. The bounded local file `.local/console-v1/teleos-notices.json` stores the choice, attempts, retry delay, last verified result, success time and dismissed build. After seven days without a successful check, the cached offer expires. A damaged file disables the service without locking the library.

## How maintainers identify a release

1. The reader requests the [latest published release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) for the official repository. A branch push, tag alone, draft, prerelease, shop change or website edit cannot announce an update. A missing or unusable release leaves manual guidance available.
2. It verifies the repository and owner IDs, public visibility and default branch. It resolves the release tag, including annotated tags, and checks ancestry on `main`. The tag must be `vMAJOR.MINOR.PATCH` or `vMAJOR.MINOR.PATCH+build.NUMBER`. A replacement build of the same version needs a new tag and larger build number.
3. It reads [package.json](../package.json) at that commit. Keep the normal two-space JSON format and trailing newline. The name, entry point, version and `teleosBuild` must match the release. The `teleosUpdate` block gives the library format, oldest compatible build and sorted target list. Review these fields for each release. The [validator](../src/updates/announcement.cjs) rejects incompatible targets, regressions, reused release identities and changes to a known tag’s commit.
4. Use a short plain-text first line of at most 200 characters in the release notes. Unsuitable text falls back to standard instructions. The client constructs its own guide and GitHub links. It ignores download URLs, assets and release instructions as inputs to the updater.
5. To withdraw a notice, prefix that release’s title with `[Withdrawn] `, leaving the tag, revision, version and compatibility metadata intact. A successful recheck retires the offer. A client that saw the withdrawal will require a newer build for another offer. Do not retarget or reuse a tag. Deleting a release alone cannot reliably withdraw a cached result.

This is a GitHub advisory. It requires no separate notice server or notice signing key. It grants no installation authority. The [signed package verifier](../src/updates/system-release.cjs) and Boot’s trusted updates remain separate. Review the installation independently using the [installation guide](agent-install-instructions.md).

## Focused development checks

Run in a disposable contributor checkout with a recent system Git. The tests use temporary libraries, local Git fixtures and simulated network responses.

```sh
node --test --test-concurrency=1 tests/console-notices.test.cjs tests/notice-host.test.cjs tests/notice-storage.test.cjs tests/notice-menu.test.cjs tests/check-invitation.test.cjs tests/update-menu.test.cjs tests/system-release.test.cjs
```

For a release, repeat startup, offline recovery, a denied source, a retracted release, opt-out, each prompt choice and full-screen controller navigation on each supported desktop. Review the proposed public release and verify the guide separately before publication.
