# Installation checks in development

Universal has no public installer or production signing identity. Use [standalone previews](previews.md) only for private checks on compatible desktops. Stay with [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) on macOS unless deliberately testing Universal. These tests never inspect or update a Mac installation.

## Bind the review to one distribution

The [release reader](../src/updates/system-release.cjs) uses [Node's Ed25519 verification](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback). The caller supplies an independently trusted public key, selected HTTPS GitHub source, target and exact archive URL. A signing key supplied inside the download cannot establish trust. Only the [test fixtures](../tests/distribution.cjs) create key pairs. They stay in memory and carry no release authority.

The detached signature covers the ASCII domain `TeleOS Universal distribution v1`, one zero byte and the exact UTF-8 record. Format 1 uses the reader’s fixed field order, compact JSON and one trailing newline. It binds the publisher's application, source and commit to one target, version, build, Electron version, library format, archive length and SHA-256 digests for the archive, inventory and application manifest. Refuse extra keys, duplicate keys or another encoding even if signed.

A proposed upgrade must retain the publisher, source, target and external library format. Its public version cannot decrease. Require a higher build and a new archive and inventory. Repackaging the same source at the same version is possible. Publisher changes and key rotation need a separate review. Never infer trust from the website, an existing login, an unsigned version feed or a successful build.

Run `node --test tests/system-release.test.cjs` to exercise the record checks for all six target identifiers. These are local data checks. Actual shipping requires trusted key provisioning, a release review and independent verification of the native binaries.

## Check the download outside the app

The [image reader](../src/updates/system-image.cjs) runs in plain Node in an independently trusted installer. It hashes the archive, checks its name and length, then checks the extracted inventory against the signed hash. It compares the exact target, executable machine header, payload hashes, file modes, version, main program, zero contributor default and notices. It rejects additional files, linked storage, settings overrides and local library metadata. Only the pinned internal Mac framework aliases are allowed. Use a stable, private local directory with no concurrent writers.

Run `node --test tests/system-image.test.cjs`. The tests use inert CPU headers and synthetic files. A separate development run compared the twelve extracted [previews](previews.md) with the Python checker and Node reader using disposable signatures over test records. Neither these signatures nor the headers can authenticate a publisher or prove that a build runs on another platform. Windows cannot preserve POSIX file modes for this offline check of Unix packages. Test on the matching desktop before approving any build.
