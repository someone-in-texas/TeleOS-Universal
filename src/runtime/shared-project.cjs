'use strict'
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { location } = require('../packages/installed.cjs')
const { recheck } = require('../packages/tree.cjs')
const { receipts, receiptKey } = require('../updates/receipts.cjs')
const { releaseInfo, limitFor } = require('../updates/manifest.cjs')
const { relative, originals, detach } = require('./game-grants.cjs')
const { packageJob } = require('./shop-copy.cjs')

const targets = new WeakMap()
function check(ok) {
  if (!ok) throw new Error('Review the original game project and update source again')
}

// Only a reviewed, external, non-checkout project can be detached. Never
// stage, rename, mark, remove or replace any files in the author's folder.
async function externalProject(library, scan, item, shared, signal) {
  const { storage, home, channels, local } = library
  const { id, kind, digest: manifest } = item
  const root = storage.cartridgeFolder()
  const origin = directory(root)
  const view = home.games.find(game => game.id === id)
  const where = location(view)
  const record = local.records().find(entry => entry.id === id)
  check(scan.project(item) && kind === 'game' && view?.external && channels?.mark &&
    shared.binding === item.binding && shared.current.id === id && shared.current.kind === kind &&
    shared.current.digest === manifest && shared.current.source === item.source &&
    record && record.manifest === manifest && where?.folder === record.folder &&
    where.manifest === manifest && where.repository === item.source && relative(root, record.folder) === undefined)
  const { folder } = record
  const stat = directory(folder)
  let records
  function current() {
    signal.throwIfAborted()
    storage.checkCurrent()
    check(library.channels === channels && home.games.includes(view) && !home.missingGames?.some(g => g.id === id) &&
      !receipts(storage).has(id) && !library.copies.records().has(id) && !originals(storage).some(row => row.id === id) &&
      isDeepStrictEqual(local.records().find(row => row.id === id), record))
    directory(root, origin)
    directory(folder, stat)
    check(!info(path.join(folder, '.git')) && scan.current(item))
    if (records) recheck(records)
  }
  current()
  const result = await packageJob({ folder, id, kind, manifest, reference: true }, signal)
  check(result.runtime === record.fingerprint)
  records = result.records
  current()
  const target = Object.freeze({ current, id, shared })
  targets.set(target, { library, record })
  return target
}

function projectCurrent(target, library, release) {
  check(targets.get(target)?.library === library && release.channel === 'repository' && release.kind === 'game' &&
    release.id === target.id && release.source === target.shared.current.source)
  target.current()
}

function reserveProject(target, library, release, reserve) {
  projectCurrent(target, library, release)
  const { record } = targets.get(target)
  targets.delete(target)
  const restore = detach(library.storage, record)
  try {
    const undo = reserve()
    return () => { restore(); undo() }
  } catch (error) {
    restore()
    throw error
  }
}

// Reveal is an explicit desktop action. A missing, moved or replaced
// project cannot become a new source of data or an automatic fallback.
function originalFolder(library, item) {
  const { storage } = library
  storage.checkCurrent()
  const record = receipts(storage).get(item.id)
  check(item.kind === 'game' && item.direct && receiptKey(record) === item.direct)
  const original = originals(storage).find(row => row.id === item.id)
  check(original)
  directory(original.folder)
  const bytes = readDirect(path.join(original.folder, 'cartridge.xml'), limitFor('game'))
  const info = releaseInfo('game', bytes)
  check(info.id === original.id && info.digest === original.manifest)
  return original.folder
}

module.exports = { externalProject, projectCurrent, reserveProject, originalFolder }
