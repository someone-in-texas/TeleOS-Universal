'use strict'
const { createHash } = require('node:crypto')
const { portable } = require('../packages/files.cjs')

const hash = record => createHash('sha256').update(JSON.stringify(record)).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const shelf = /^\.teleos-recovery-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function check(ok) {
  if (!ok) throw new Error('Check the interrupted package update in Settings. Keep both copies.')
}

function directoryKey(stat) {
  check(stat?.isDirectory() && !stat.isSymbolicLink())
  return hash([String(stat.dev), String(stat.ino)])
}

function pendingExchange(storage) {
  const record = storage.values?.pendingExchange
  if (record === undefined) return
  check(record && typeof record === 'object' && !Array.isArray(record))
  const { format, library, kind, id, folder, name, metadata, root, recovery, original, candidate, checksum } = record
  const data = { format, library, kind, id, folder, name, metadata, root, recovery, original, candidate }
  check(Object.keys(record).length === 12 && format === 1 && library === storage.approvalScope &&
    [library, metadata, root, recovery, original, candidate].every(digest) &&
    new Set([root, recovery, original, candidate]).size === 4 &&
    (kind === 'controller' || kind === 'game') && typeof id === 'string' && id.length > 0 && id.length <= 256 &&
    portable(folder) && typeof name === 'string' && shelf.test(name) && checksum === hash(data))
  return Object.freeze({ ...data, checksum })
}

function requireIdle(storage) {
  check(storage.values?.pendingExchange === undefined)
}

// Keep the exact note digest and four directory identities in the same
// settings store as both ledgers. A crash must never make the candidate
// appear to have the previous receipt.
function beginExchange(storage, target, record, saved, hidden, next) {
  storage.checkCurrent()
  requireIdle(storage)
  const data = { format: 1, library: storage.approvalScope, kind: record.kind, id: record.id,
    folder: record.folder, name: saved.name, metadata: saved.metadata, root: directoryKey(target.origin),
    recovery: directoryKey(hidden), original: directoryKey(target.stat), candidate: directoryKey(next) }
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

module.exports = { directoryKey, pendingExchange, requireIdle, beginExchange, finishExchange }
