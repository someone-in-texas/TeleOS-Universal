# Working on TeleOS Universal

Universal is an independent desktop host. TeleOS for Mac remains the official, recommended option on macOS. Permit voluntary Universal testing there. Never block it or route Mac users to it by default.

For a player, follow the [preview setup guide](docs/agent-install-instructions.md). For a personal game, use the [authoring guide](docs/authoring.md) and [player agreement](player/AGENTS.md.in). These paths use this checkout without cloning Platform, the website, the Game Gallery or another edition. Leave console code and contributor settings alone for both tasks.

For new or updated games, use [Universal Saves](docs/game-saves.md) by default for durable progress. Check an existing game's API and storage first. Preserve readable files, old keys, identity and the player's recovery path. Offer a migration separately when it would extend the requested edit.

## Working on the console

When someone specifically wants to help with Universal, Mac or Platform, use [the console contribution guide](docs/agent-console-development.md). Offer the optional Signal Bench input and resume check only for relevant volunteer tasks. Leave Comet Run and the player's library in place.

For a compatibility report, use the [local test](docs/testing.md), keep reports private by default and follow [private reporting](SECURITY.md) for sensitive findings. Never submit a report for the player without permission. Increment `teleosBuild` for a distinct reviewed Universal candidate and keep its number separate from the package digest. Coordinate release versions with Platform.

- Check repository root, branch, status, both remote URLs and staged paths. Respect forks. Local config, links and shared contracts never authorize changes, installation, migration, publishing or deployment elsewhere.
- Review the Platform pin, inventory, applicable specifications and default bundle before changing behavior. Preserve existing cartridges, IDs, shops, profiles and APIs unchanged across hosts. Put OS differences behind host services. Separate observed behavior, parity gaps and future ideas. Update tests, evidence, docs, versioning and website impact independently. Website timing cannot block any gate.
- Treat game content as untrusted. Keep renderers sandboxed and isolated from Node, files, credentials and system services. Verify IPC origin, frame and payload. Deny unnecessary permissions. Never use a real installation or personal data in tests. No contributor overrides, host changes or unattended downloads from catalogs.
- Keep Windows and Linux x64 and ARM64 in every build and test plan. Report exact execution mode and architecture. No hardware, parity or support claims from a cross-build, simulation or skipped check. Run the documented checks before a focused commit.
- Check reviewed dependency locks and upstream notices, commercial and media rights, attribution, links, clean-clone commands, secrets and all outgoing history before proposing promotion. Keep ignored work, paths, personal data, screenshots, unreviewed media and generated output out of Git. Publication needs separate authorization.
- Use the [candidate verification rules](docs/targets.md#candidate-verification) for changes to the host. Match the official Mac appearance by default. Recheck every affected target, repeat the core suite on release commits and preserve failed attempts. Report VM software, physical behavior and historical results separately. Never infer approval from a test run.
