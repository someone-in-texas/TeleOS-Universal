# Game API reference

[Resources/Bridge.js](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/fc3e814f16f52e65c06a2c87944fab8f150630aa/Resources/Bridge.js) is the exact public TeleOS for Mac 2.1.0 source at `fc3e814f16f52e65c06a2c87944fab8f150630aa`. Copyright 2026 someone-in-texas. The [MIT license](../../LICENSE) is identical to the one in that commit. No media or game assets are included here.

[The builder](../../tools/bridge.py) checks SHA-256 before adapting the document-start script for Electron. Keep this copy byte-identical. Refresh only after reviewing the Platform baseline, diffing the game API and repeating the isolated native and simulation tests. The bridge source is host code. It is never served through the game's asset map. Unavailable rumble has no actuator, device handle or output channel.
