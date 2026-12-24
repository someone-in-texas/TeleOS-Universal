'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { testChannels } = require('./activate.cjs')
const { selection } = require('./shared-selection.cjs')
const { channels } = require('../src/host/channels.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { ownedCopy } = require('../src/runtime/verified-copy.cjs')

async function owned(t, controller = false, build) {
  const fixture = await selection(t, controller, h => {
    const { base, library, storage } = h
    library.channels = testChannels()
    if (build) {
      const scratch = path.join(base, 'helper')
      fs.mkdirSync(scratch)
      Object.assign(library.channels, channels(path.resolve(__dirname, '..'), build, scratch))
    }
    if (controller) return
    const [{ id, manifest, fingerprint }] = library.local.records()
    const folder = path.join(storage.cartridgeFolder(), id)
    library.local.forget(id)
    fs.renameSync(h.folder, folder)
    h.folder = folder
    h.gameFile = path.join(folder, 'cartridge.xml')
    library.copies.remember({ id, shop: '5'.repeat(64), source: '6'.repeat(64), manifest,
      digest: tree(folder).digest, runtime: fingerprint })
    library.refresh()
  })
  const { library, software, original, shared, settings } = fixture
  const file = controller ? fixture.padFile : fixture.gameFile
  const folder = path.dirname(file)
  const verify = (item = original, approval = shared) =>
    ownedCopy(library, software.scan, item, approval, settings.signal)
  return { ...fixture, file, folder, root: path.dirname(folder), verify }
}

module.exports = { owned }
