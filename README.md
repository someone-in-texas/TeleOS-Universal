# TeleOS Universal

Development host for TeleOS cartridges. Windows x86-64, Windows ARM64, Linux x86-64 and Linux ARM64 are equal primary targets. The development probe is not a released console.

[TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) is the official, recommended Mac experience. Universal on Intel Macs and Apple Silicon is permitted for development and voluntary unofficial testing. Never block Universal on macOS or recommend it there automatically. A future dismissible first-launch notice will offer **Get TeleOS for Mac** and **Continue with Universal** once and remember the choice.

Use a native Node.js 24 installation (minimum 22.12) and npm. From this directory run the following checks.

```sh
npm ci --ignore-scripts
npm run targets
npm test
```

The lockfile and [matrix](targets.json) pin Electron and the release archive digests. These checks compare configuration with npm's embedded checksum table and inspect the extractor package. They do not run a foreign binary. No sibling repositories or workspace preferences are required.

## Stage a resource bundle

Run `python3 -I tools/resources.py stage --profile fork --out sample` in a fresh checkout, or use `py -3` in place of `python3` on Windows. Python 3.9+ is needed for building resources and the test suite. [Offline builds](docs/resources.md) use the locked Platform contract and redistributable fixtures without npm, network access or a sibling checkout.
