# Offline resource builds

Use Python 3.9+ with the standard library from this checkout, even before npm setup. Substitute `py -3` for `python3` on Windows. Use a fresh output name for each stage.

```sh
python3 -I tools/resources.py validate
python3 -I tools/resources.py list --profile fork
python3 -I tools/resources.py stage --profile fork --out sample
python3 -I tools/resources.py stage --profile minimal --compare out/sample/manifest.json --out pad-only
```

[Platform](https://github.com/someone-in-texas/TeleOS-Platform) owns [schema 1](../vendor/contract/profile.schema.json) and the single implementation. The [lock](../contract.lock.json) records its exact commit and every file digest. Standalone builds use only reviewed local files. Verified vendor code is imported after checking the lock. Never modify a vendored file or execute resource code to prepare a bundle.

The standalone default is a tiny fork fixture. The official **production selection** is [official.json](../vendor/contract/profiles/official.json). Supply a clean export of the corresponding public Mac tree including LICENSE and NOTICE using `--profile official --root mac=PATH`. The CLI validates every approved file before writing. Never point a root into a checkout, personal library, ignored draft, cache or previous output. Staging selects resources for a build. It does not install games, grant trust to a catalog or establish device support.

For your own selection copy [fork.json](../vendor/contract/profiles/fork.json) outside vendor to an ignored name such as `demo.local.json`. Pass `--profile demo.local.json --root studio=PATH` for a complete replacement using a named clean export. Declare every input, ID, version, checksum and notice. Remove unwanted entries including unused notices. A game folder under Cartridges and a profile under Controllers are independent choices. The primary reference for release restrictions is the Platform bundle guide at the locked revision. Keep the MIT license and media and catalog notices with covered content. Review the terms for each platform and fork.

For an intentional refresh, review the new Platform contract commit and diff first. Export only its tracked contract/ tree into vendor/, regenerate SHA-256 entries and the exact revision, and review the lock and sources together. Verify with `python3 -I tools/resources.py validate --verify-source PATH_TO_PLATFORM`. Run the clean offline stage, tampering tests and official comparison before committing. Never copy uncommitted files or local configuration.
