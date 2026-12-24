'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { portable, directory, local } = require('../packages/files.cjs')

const hash = record => createHash('sha256').update(JSON.stringify(record)).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const shelf = /^\.teleos-recovery-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const staged = /^\.manifest-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function check(ok) {
  if (!ok) throw new Error('Check the interrupted package update in Settings. Keep both copies.')
}

function nodeKey(stat) {
  check(stat && !stat.isSymbolicLink())
  return hash([String(stat.dev), String(stat.ino)])
}

function directoryKey(stat) {
  check(stat?.isDirectory())
  return nodeKey(stat)
}

// Only bind this ID. An unrelated preference or another project's
// location can change while a player is deciding what to do.
function registrationKey(storage, id) {
  const { gameCopies, shopReceipts, originalProjects } = storage.values
  return hash([gameCopies, shopReceipts, originalProjects].map(book =>
    book?.entries.filter(entry => entry.id === id) ?? []))
}

function pendingExchange(storage) {
  const record = storage.values?.pendingExchange
  if (record === undefined) return
  check(record && typeof record === 'object' && !Array.isArray(record))
  const { format, library, kind, id, folder, name, metadata, root, recovery, original, candidate, checksum } = record
  check(library === storage.approvalScope && [library, metadata, root, candidate].every(digest) &&
    (kind === 'controller' || kind === 'game') && typeof id === 'string' && id.length > 0 && id.length <= 256 &&
    portable(folder) && typeof name === 'string')
  if (format === 2) {
    const { manifest, entry, channel } = record
    const data = { format, library, kind, id, folder, name, metadata, root, candidate, manifest, entry, channel }
    check(Object.keys(record).length === 13 && staged.test(name) && digest(manifest) && digest(entry) &&
      new Set([root, candidate, manifest]).size === 3 && ['pinned', 'repository', 'direct'].includes(channel) &&
      (kind !== 'game' || folder === id) && checksum === hash(data))
    return Object.freeze({ ...data, checksum })
  }
  const data = { format, library, kind, id, folder, name, metadata, root, recovery, original, candidate }
  check(Object.keys(record).length === 12 && format === 1 && digest(recovery) && digest(original) &&
    new Set([root, recovery, original, candidate]).size === 4 && shelf.test(name) && checksum === hash(data))
  return Object.freeze({ ...data, checksum })
}

function requireIdle(storage) {
  check(storage.values?.pendingExchange === undefined)
}

// Keep the exact note digest and four directory identities in the same
// settings store as both ledgers. A crash must never make the candidate
// appear to have the previous receipt.
function beginExchange(storage, target, record, saved, hidden, next) {
  const data = { format: 1, library: storage.approvalScope, kind: record.kind, id: record.id,
    folder: record.folder, name: saved.name, metadata: saved.metadata, root: directoryKey(target.origin),
    recovery: directoryKey(hidden), original: directoryKey(target.stat), candidate: directoryKey(next) }
  return writePending(storage, data)
}

// Save the staged entry's identity in the same write that records the
// installation. No absolute path or download authority belongs here.
function beginPublication(storage, stage, id, channel) {
  const kind = stage.entryName === 'cartridge.xml' ? 'game' : 'controller'
  const folder = path.basename(stage.target), name = path.basename(stage.staged)
  const root = kind === 'game' ? storage.cartridgeFolder() : storage.controllerFolder()
  const stat = local(stage.staged), entry = stage.owned.get(stage.staged)
  check(stage.root === root && stage.target === path.join(root, folder) && stage.staged === path.join(root, name) &&
    stat.isFile() && stat.nlink === 1n && stat.dev === entry.node.dev && stat.ino === entry.node.ino)
  return writePending(storage, { format: 2, library: storage.approvalScope, kind, id, folder, name,
    metadata: registrationKey(storage, id), root: directoryKey(directory(root, stage.folders.get(root))),
    candidate: directoryKey(directory(stage.target, stage.folders.get(stage.target))),
    manifest: nodeKey(stat), entry: entry.digest, channel })
}

function writePending(storage, data) {
  storage.checkCurrent()
  requireIdle(storage)
  storage.values.pendingExchange = Object.freeze({ ...data, checksum: hash(data) })
  try {
    const pending = pendingExchange(storage)
    storage.write()
    return pending
  } catch (error) {
    delete storage.values.pendingExchange
    throw error
  }
}

// Write a completed receipt or a verified restoration and the cleared
// journal together. Failed writes keep the interruption visible.
function finishExchange(storage, expected, commit = () => storage.write()) {
  storage.checkCurrent()
  const current = pendingExchange(storage)
  check(current && expected && current.checksum === expected.checksum)
  delete storage.values.pendingExchange
  try { commit() } catch (error) {
    storage.values.pendingExchange = current
    throw error
  }
}

module.exports = { directoryKey, nodeKey, registrationKey, pendingExchange, requireIdle,
  beginExchange, beginPublication, finishExchange }
