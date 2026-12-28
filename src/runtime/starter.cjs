'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { check } = require('../packages/xml.cjs')
const { info, directory, folders, readLocked } = require('../packages/files.cjs')
const { tree, recheck } = require('../packages/tree.cjs')
const { gameFolderName, project } = require('../packages/project.cjs')
const { stageExport, discard } = require('../packages/install.cjs')
const comet = require('../packages/comet.cjs')
const { cometStarter } = require('../updates/github.cjs')
const { requireIdle } = require('../updates/exchange-journal.cjs')
const { receipts, forgetReceipt } = require('../updates/receipts.cjs')
const { GameCopies, matchesReceipt } = require('./game-copies.cjs')
const { publishNew } = require('./new-copy.cjs')
const { unused, noOtherCopy } = require('./library.cjs')
const { version } = require('../../package.json')

const { id, pin } = comet
const key = name => name.normalize().toLowerCase()
const historical = new Set([
  '0fdf782ff1d9c3ea4f95652d677945b9e46dfadacb7061f7dcd1e10d27241e94', // 4.0.1
  '4b203f7f09350d9f8e65e8918eeef656773b656d527cb0d09263aa3486e9d49d' // 4.1.0
])

function vacant(root, name) {
  const names = folders(root)
  return names.length < 128 && !info(path.join(root, name)) && !names.some(other => key(name) === key(other))
}

// The legacy player library, if present, is a sibling inside the same
// claimed store. Never touch an application directory or a source checkout.
// Moving a personal game does not approve it. Use the normal Add Game review.
function migrate(storage, home) {
  const root = storage.cartridgeFolder()
  const old = path.join(path.dirname(root), 'Cartridges')
  const parent = directory(root)
  let original, names
  try {
    if (!info(old)) return
    original = directory(old)
    if (info(path.join(old, '.git')) || info(path.join(old, 'cartridge.xml'))) return
    names = folders(old)
  } catch { return } // Do not follow a redirected or inaccessible old library.
  for (const name of names) {
    if (!gameFolderName(name)) continue
    const source = path.join(old, name), target = path.join(root, name)
    try {
      const candidate = directory(source)
      if (info(path.join(source, '.git'))) continue
      const { game } = project(source)
      const content = tree(source, { strict: true, byteLimit: 64 * 1024 ** 2 })
      const retired = game.id === id && historical.has(content.digest)
      if (!retired && (!vacant(root, name) || !unused(storage, home, game.id))) continue
      storage.checkCurrent()
      directory(root, parent)
      directory(old, original)
      directory(source, candidate)
      recheck(content.records)
      if (retired) {
        const archive = fs.mkdtempSync(path.join(root, '.Game-Recovery-'))
        fs.renameSync(source, path.join(archive, name))
      } else if (vacant(root, name)) fs.renameSync(source, target)
    } catch { /* Preserve any conflict, broken game or redirected project in place. */ }
  }
  try { directory(old, original); fs.rmdirSync(old) } catch { /* Only remove an empty library. */ }
}

function publish(storage, home, pkg) {
  const copies = new GameCopies(storage)
  const root = storage.cartridgeFolder()
  const parent = directory(root)
  const { files, hashes, release } = pkg
  copies.available(id)
  check(vacant(root, id) && unused(storage, home, id))
  const stage = stageExport(root, id, 'cartridge.xml', files, hashes)
  try {
    const content = tree(stage.target, { strict: true, manifest: stage.staged })
    const current = project(stage.target, { stagedManifest: stage.staged })
    comet.manifest(current.game)
    check(current.game.info.version === release.version && current.game.manifest === hashes['cartridge.xml'])
    stage.records = content.records
    const copy = { id, manifest: current.game.manifest, digest: content.digest,
      runtime: current.fingerprint, starter: release.sha256 }
    publishNew(storage, stage, id, 'direct', () => {
      storage.checkCurrent()
      directory(root, parent)
      return !storage.values.cometRunSetup && unused(storage, home, id)
    }, write => copies.reserve(copy, write), folder => readLocked(folder, hashes))
  } finally {
    if (!stage.published && !stage.retained) discard(stage)
  }
}

// One setup per library. Never fetch from a catalog, inherit a login or
// consult the network while refreshing the shelf. Smoke is always offline.
async function setupStarter(app, storage, original, { online = false, send } = {}) {
  if (!original.starter || original.profilePreview) return false
  if (storage.values.cometRunSetup !== undefined) {
    // A player may have removed the installed folder in the file manager.
    // A renamed folder or a pending update is not an uninstall.
    const root = storage.cartridgeFolder()
    if (storage.values.cometRunSetup === 1 && !info(path.join(root, id))) {
      const copies = new GameCopies(storage)
      if (removable({ storage, copies }) && noOtherCopy(storage, id) && vacant(root, id)) {
        forgetReceipt(storage, id, copies.without(id))
      }
    }
    return false
  }
  requireIdle(storage)
  storage.checkCurrent()
  const home = { games: original.games.filter(game => game.id !== id), profiles: original.profiles }
  migrate(storage, home)
  let added = false
  if (unused(storage, home, id)) {
    check(vacant(storage.cartridgeFolder(), id))
    const root = path.join(path.dirname(app), 'resources', 'Starter', 'CometRun')
    const offline = comet.verified(readLocked(root, pin.files), pin.release)
    let offer
    if (online) {
      try { offer = await cometStarter(version, send) } catch { /* Use the reviewed offline version. */ }
    }
    storage.checkCurrent()
    requireIdle(storage)
    if (offer) {
      try { publish(storage, home, offer); added = true } catch {
        // A corrupt or incomplete offer may fail stricter on-disk checks.
        // Never overlay a pending exchange or any files that appeared.
        requireIdle(storage)
      }
    }
    if (!added) publish(storage, home, offline)
    added = true
  }
  storage.values.cometRunSetup = 1
  try { storage.write() } catch (error) { delete storage.values.cometRunSetup; throw error }
  return added
}

function removable(library) {
  const { storage, copies } = library
  storage.checkCurrent()
  requireIdle(storage)
  const record = copies.records().get(id)
  if (!record) return
  const receipt = receipts(storage).get(id)
  if (record.starter) check(!receipt)
  else if (record.direct || record.pin) check(comet.official(receipt) && matchesReceipt(record, receipt))
  else {
    // A copy installed from a local shop has to pass the reserved-ID
    // fingerprint check again. Absence grants no authority to forget it.
    check(!receipt)
    copies.verified(record)
  }
  return { record, receipt }
}

// Keep the full project, its recovery files and all progress. Unregister
// only this game so the Gallery can use its exact ID again.
function removeStarter(library, review) {
  const { storage, copies } = library
  check(review && isDeepStrictEqual(review, removable(library)))
  const root = storage.cartridgeFolder()
  const source = path.join(root, id)
  const original = directory(source)
  const archive = fs.mkdtempSync(path.join(root, '.Game-Recovery-'))
  const backup = path.join(archive, id)
  directory(archive)
  directory(source, original)
  check(!info(backup))
  fs.renameSync(source, backup)
  const state = storage.values.cometRunSetup
  try {
    directory(backup, original)
    storage.values.cometRunSetup = 1
    forgetReceipt(storage, id, copies.without(id))
  } catch (error) {
    if (state === undefined) delete storage.values.cometRunSetup
    else storage.values.cometRunSetup = state
    if (!info(source)) {
      directory(backup, original)
      fs.renameSync(backup, source)
    }
    throw error
  }
  return backup
}

module.exports = { setupStarter, removable, removeStarter }
