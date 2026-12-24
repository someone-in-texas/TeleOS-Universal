'use strict'
const path = require('node:path')
const { directory, info, readDirect, readLocked } = require('../packages/files.cjs')
const { location } = require('../packages/installed.cjs')
const { identity, recheck, tree } = require('../packages/tree.cjs')
const { receipts, receiptKey } = require('../updates/receipts.cjs')
const { releaseInfo, manifestFor, limitFor } = require('../updates/manifest.cjs')
const { noOtherCopy } = require('./library.cjs')
const { packageJob } = require('./shop-copy.cjs')
const inspected = new WeakMap()

function check(ok) {
  if (!ok) throw new Error('The installed package changed. Check the original files and receipt.')
}

// A visible listing and a matching ID cannot choose an update path. Resolve
// the exact personal installation again from the host's current library.
async function verifiedCopy(library, installed, signal) {
  const { storage, home, channels } = library
  const { id, kind, digest: manifest, folder: name } = installed
  const key = receiptKey(installed)
  const game = kind === 'game'
  const root = game ? storage.cartridgeFolder() : storage.controllerFolder()
  const origin = directory(root)
  const folder = path.join(root, name)
  const stat = directory(folder)
  const view = (game ? home.games : home.profiles).find(item => item.id === id)
  const source = location(view)
  const original = game && library.copies.records().get(id)
  check(source?.folder === folder && source.manifest === manifest && !view.external &&
    channels?.exchange && (game ? original?.pin === key && original.manifest === manifest &&
      original.digest === installed.content && original.shop === installed.shopKey &&
      original.source === installed.listing : view.bundled === false))
  const runtime = original?.runtime
  let records
  function current() {
    signal.throwIfAborted()
    storage.checkCurrent()
    check(library.channels === channels && receiptKey(receipts(storage).get(id)) === key)
    directory(root, origin)
    directory(folder, stat)
    check(channels.read(folder) === 'pinned' && !info(path.join(folder, '.git')))
    const all = [...home.games, ...home.profiles].filter(item => item.id === id)
    check(all.length === 1 && all[0] === view && !library.local.records().some(row => row.id === id) &&
      !home.missingGames?.some(item => item.id === id) && noOtherCopy(storage, id, folder))
    const copy = library.copies.records().get(id)
    check(game ? copy?.pin === key && copy.runtime === runtime && copy.manifest === manifest &&
      copy.digest === installed.content && copy.shop === installed.shopKey &&
      copy.source === installed.listing : !copy)
    if (records) recheck(records)
    signal.throwIfAborted()
  }
  current()
  const entry = manifestFor(kind), file = path.join(folder, entry)
  if (!game) records = [[folder, identity(stat)], [file, identity(info(file))]]
  const bytes = game ? readDirect(file, limitFor(kind)) :
    readLocked(folder, { [entry]: manifest }, 65536).get(entry)
  const declaration = releaseInfo(kind, bytes)
  check(declaration.id === id && declaration.version === installed.version && declaration.digest === manifest &&
    declaration.network === installed.network && (declaration.policy ?? null) === installed.policy &&
    (declaration.minimum ?? null) === installed.minimum)
  if (game) {
    const result = await packageJob({ folder, id, kind, manifest, pinned: true }, signal)
    check(result.digest === installed.content && result.runtime === runtime)
    records = result.records
  }
  current()
  function recovered(backup) {
    directory(root, origin)
    directory(backup, stat)
    check(channels.read(backup) === 'pinned')
    if (game) {
      check(tree(backup, { strict: true, byteLimit: 48 * 1024 ** 2 }).digest === installed.content)
    } else readLocked(backup, { [entry]: manifest }, 65536)
  }
  const target = Object.freeze({ root, origin, folder, stat, view, key, current, recovered, channels, runtime })
  inspected.set(target, library)
  return target
}

function claimTarget(target, library, key) {
  check(library && inspected.get(target) === library && target.key === key && inspected.delete(target))
  target.current()
}

module.exports = { verifiedCopy, claimTarget }
