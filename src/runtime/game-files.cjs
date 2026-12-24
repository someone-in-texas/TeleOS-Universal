'use strict'
const { local } = require('../packages/files.cjs')

// Keep paths out of the shelf model. Modification times only trigger a
// rescan. The content comparison at launch is independent of this hint.
const observed = new WeakMap()

function stamp(name) {
  try {
    const file = local(name)
    if (file.isFile() && file.nlink === 1n) {
      return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':')
    }
  } catch { /* unavailable or unsafe */ }
  return null
}

function track(game, manifest, entry) {
  observed.set(game, { manifest, entry, xml: stamp(manifest), page: stamp(entry) })
  return game
}

function changed(game) {
  const record = observed.get(game)
  if (!record) return false
  const xml = stamp(record.manifest), page = stamp(record.entry)
  if (xml === record.xml && page === record.page) return false
  Object.assign(record, { xml, page })
  return true
}

module.exports = { track, changed }
