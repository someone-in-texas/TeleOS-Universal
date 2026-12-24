# Installation checks in development

Universal has no public installer or production signing identity. Use [standalone previews](previews.md) only for private checks on compatible desktops. Stay with [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) on macOS unless deliberately testing Universal. These tests never inspect or update a Mac installation.

## Bind the review to one distribution

The [release reader](../src/updates/system-release.cjs) uses [Node's Ed25519 verification](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback). The caller supplies an independently trusted public key, selected HTTPS GitHub source, target and exact archive URL. A signing key supplied inside the download cannot establish trust. Only the [test fixtures](../tests/distribution.cjs) create key pairs. They stay in memory and carry no release authority.

The detached signature covers the ASCII domain `TeleOS Universal distribution v1`, one zero byte and the exact UTF-8 record. Format 1 uses the reader’s fixed field order, compact JSON and one trailing newline. It binds the publisher's application, source and commit to one target, version, build, Electron version, library format, archive length and SHA-256 digests for the archive, inventory and application manifest. Refuse extra keys, duplicate keys or another encoding even if signed.

A proposed upgrade must retain the publisher, source, target and external library format. Its public version cannot decrease. Require a higher build and a new archive and inventory. Repackaging the same source at the same version is possible. Publisher changes and key rotation need a separate review. Never infer trust from the website, an existing login, an unsigned version feed or a successful build.

Run `node --test tests/system-release.test.cjs` to exercise the record checks for all six target identifiers. These are local data checks. Actual shipping requires trusted key provisioning, a release review and independent verification of the native binaries.

## Check the download outside the app

The [image reader](../src/updates/system-image.cjs) runs in plain Node in an independently trusted installer. It hashes the archive, checks its name and length, then checks the extracted inventory against the signed hash. It compares the exact target, executable machine header, payload hashes, file modes, version, main program, zero contributor default and notices. After parsing the metadata, it checks the file digests, signed index and directory entries again, including when changes have the same size and timestamp. It rejects additional files, linked storage, settings overrides and local library metadata. Only the pinned internal Mac framework aliases are allowed. Use a stable, private local directory with no concurrent writers.

Run `node --test tests/system-image.test.cjs`. The tests use inert CPU headers and synthetic files. A separate development run compared the twelve extracted [previews](previews.md) with the Python checker and Node reader using disposable signatures over test records. Neither these signatures nor the headers can authenticate a publisher or prove that a build runs on another platform. Windows cannot preserve POSIX file modes for this offline check of Unix packages. Test on the matching desktop before approving any build.

## Review, start and recover

The [development installer](../src/updates/system-install.cjs) has no network client or production entry point. It runs outside Electron. It receives one archive, a verified source selection, an independent publisher pin, a native signer, a specific new destination and the path to a marked Universal test library. A review shows the source, target, commit, release digests, version, policy, locations and current build. No game data is copied or migrated. Use a separate, empty test library for each test. Never point this at a personal installation.

1. The host checks the target, tools, native policy, library ownership, archive and existing installation. Refuse running apps and occupied libraries. Initial installation requires a **new** folder. Updates need the original location, publisher and library. A review expires on first use. Only an exact `INSTALL` response to that review allows writes. Repeat the checks after confirmation.
2. The [installation record](../src/updates/system-store.cjs) reserves the destination exclusively. An independently trusted extractor must safely unpack the approved bytes only inside the empty candidate folder, with bounded expansion and no execution. Verify the complete image and native signer before launch. Existing application copies, shortcuts and library files remain in place. One opaque library identifier binds the installation to its original store without recording its path.
3. The host launches the selected image with a fresh challenge. It owns the process handle and a private response channel. [Poll](../src/updates/system-start.cjs) every 100 ms for up to 20 seconds. Require the child’s process ID, exact program, target, version, build, signed record, challenge and library. Check the actual library lock and repeat the image, policy and readiness checks before activation.
4. Record a successful selection by creating one exclusive directory under `selections`. Each record points to the preceding signed release identity. Startup ignores unselected copies. A failed launch leaves the previous app selected. Keep incomplete copies for inspection. For a failed first install, review a fresh destination. Never silently adopt an abandoned folder.
5. A slow or unidentified process keeps its reservation. Use the same installer session to resume a check with a valid monitor. A launcher error or an invalid process ID can occur after a child starts. In that case the existing selection stays active and another update remains blocked. A verification failure after launch prevents activation even if the files return. Allow the child to exit naturally. After an interrupted installer, preserve the pending record and both folders for manual review. There is no force quit, automated deletion, repair of unknown records or guarantee against disk failure.

### Keep the installed selection after a stopped installer

The development installer can review an interrupted operation on the same computer. It accepts only an installation it can still verify. A new reservation records the installer process ID, library and directory identities, prior selection and signed candidate identity. A fresh process calls `reviewRecovery({ root, library })` with the same independent trust pins. The host must report the application and library idle. The [process existence check](https://nodejs.org/docs/latest-v24.x/api/process.html#processkillpid-signal) must report the original installer gone. An uncertain result or a reused ID blocks recovery.

Review the selected and alternate images. Before a selection marker was created, the previous build remains selected. After the marker was created, the newly selected build stays in place. Only `keepCurrent(plan, confirm)` with the exact answer `KEEP CURRENT` can finish this review. It checks the signed images, native policy, history and locks again. It writes an exclusive `kept.json` alongside the candidate and removes the matching reservation. Both application folders remain on disk. No program starts, no selection changes and no library files are written. A later update needs a new review.

Leave an incomplete first install, a legacy or malformed reservation, an existing recovery note or a changed folder for manual inspection. Preserve the entire installation. Keep the store private and free of concurrent writers throughout the operation. The [interruption test](../tests/system-recovery.test.cjs) uses a separate Node process and inert application images. It exercises both sides of the selection step, loss of the installer, conflicting reviews, cancellation, replacement of a reservation and a subsequent update.

### Native policy still required

The host must provide the independent trust pins and native tools. No production adapter ships here. Tests supply inert archives, an in-memory issuer, a substitute verifier and a launcher. A production launcher would also need to pass and independently authenticate the selected library, protect the staging area and coordinate activation with the OS. The signature on the release record alone is insufficient.

| Host | Required policy for an eventual installer |
| --- | --- |
| Windows | Check the pinned publisher and trusted Authenticode signatures on the native programs using the [default authentication policy](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool). Verify the entire signed inventory before choosing the new directory. |
| Linux | Verify the approved package signer and signed archive independently, for example with [Cosign blob verification](https://docs.sigstore.dev/cosign/verifying/verify/). Retain the sandbox and verify extracted modes. |
| macOS development | Require the expected Developer ID, a valid resource seal and [notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). The unsigned development previews do not meet this policy. Keep TeleOS for Mac independent. |

Run `node --test "tests/system-*.test.cjs"`. The [child test](../tests/system-child.test.cjs) starts the current Node executable with a fixed local script, a private IPC channel and disposable storage. It observes a live library lock and an early exit. It never runs a downloaded binary. Test native signing, safe archive extraction, restart after interruption, disk failure, OS integration and real app replacement separately on each target.
