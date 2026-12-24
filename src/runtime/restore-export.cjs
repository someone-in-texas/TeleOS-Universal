'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual: same } = require('node:util')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { directoryKey, pendingExchange, finishExchange } = require('../updates/exchange-journal.cjs')
const { releaseInfo, manifestFor, limitFor } = require('../updates/manifest.cjs')
const { channelOf, receipts, receiptKey, localKey, follows } = require('../updates/receipts.cjs')
const { matchesReceipt } = require('./game-copies.cjs')
const { noOtherCopy } = require('./library.cjs')
const { checkCopy } = require('./recovery.cjs')

const reviewed = new WeakMap()

function check(value) {
  if (!value) throw new Error('Keep both copies and check the original update records.')
}

function copies(library, pending, shelf) {
  const { id, kind, folder } = pending
  const bytes = readDirect(path.join(shelf, '.receipts.json'), 65536)
  check(createHash('sha256').update(bytes).digest('hex') === pending.metadata)
  const { format, before, after } = JSON.parse(bytes)
  const local = format === 2
  const original = local ? before.local : before.receipt
  const next = after.receipt
  const installed = receipts(library.storage).get(id)
  check(receiptKey(next) && next.kind === kind && next.id === id && next.folder === folder)
  if (local) check(!installed && !before.receipt && localKey(original, next))
  else check(format === 1 && !before.local && same(installed, original) && follows(original, next))
  const copy = library.copies.records().get(id)
  check(same(before.copy, copy))
  if (kind === 'game') {
    check(matchesReceipt(after.copy, next) && (local ?
      copy?.manifest === original.digest && copy.digest === original.content && !copy.pin && !copy.direct :
      matchesReceipt(copy, original)))
  } else check(!copy && !after.copy)
  return { original, next, local }
}

function inspect(library, catalog) {
  const { storage, channels } = library
  storage.checkCurrent()
  const pending = pendingExchange(storage)
  check(pending && channels?.read && channels.exchange)
  const { kind, folder, name, id } = pending
  const root = kind === 'game' ? storage.cartridgeFolder() : storage.controllerFolder()
  const shelf = path.join(root, name)
  const parent = directory(root), hidden = directory(shelf)
  check(directoryKey(parent) === pending.root && directoryKey(hidden) === pending.recovery &&
    !info(path.join(shelf, '.previous')) && !info(path.join(shelf, '.git')))
  const { original, next, local } = copies(library, pending, shelf)
  const live = path.join(root, folder), backup = path.join(shelf, folder)
  const current = directory(live), saved = directory(backup)
  const moved = directoryKey(current) === pending.candidate
  check([current, saved, hidden].every(stat => stat.dev === parent.dev) &&
    directoryKey(moved ? saved : current) === pending.original &&
    directoryKey(moved ? current : saved) === pending.candidate && (!local || channels.undoAdoption))
  check(noOtherCopy(storage, id, live) && !library.local.records().some(entry => entry.id === id))
  const old = moved ? backup : live
  checkCopy(old, original, channels, local ? 'direct' : channelOf(original))
  checkCopy(moved ? live : backup, next, channels, channelOf(next))
  const manifest = readDirect(path.join(old, manifestFor(kind)), limitFor(kind))
  const details = releaseInfo(kind, manifest)
  check(details.id === id && details.digest === original.digest && (details.version ?? null) === original.version)
  if (kind === 'controller') catalog.checkReplacement(manifest, live, original)
  directory(root, parent)
  directory(shelf, hidden)
  directory(live, current)
  directory(backup, saved)
  storage.checkCurrent()
  const review = Object.freeze({ id, kind, moved, title: details.title, source: original.source,
    version: original.version, candidateVersion: next.version,
    revision: original.commit?.slice(0, 7), candidateRevision: next.commit.slice(0, 7) })
  return { review, pending, local, channels, live, backup, current, saved }
}

// The only choice offered is the version that still owns the receipt.
// No renderer path, uncommitted release, network check or new grant.
function reviewExchange(library, catalog) {
  const { review, pending, channels } = inspect(library, catalog)
  reviewed.set(review, { library, catalog, channels, checksum: pending.checksum })
  return review
}

function restoreExchange(review, library, catalog, confirm) {
  const expected = reviewed.get(review)
  check(reviewed.delete(review) && expected.library === library && expected.catalog === catalog &&
    expected.channels === library.channels)
  if (confirm(review) !== true) return false
  const state = inspect(library, catalog)
  const { local, channels, pending, live, backup, current, saved } = state
  check(pending.checksum === expected.checksum && same(state.review, review))
  if (review.moved) {
    try {
      if (local) channels.undoAdoption(live, backup, current, saved)
      else channels.exchange(live, backup, current, saved)
    } catch { /* A response can be lost after a successful swap. Verify both results below. */ }
  }
  const restored = inspect(library, catalog)
  check(restored.pending.checksum === pending.checksum && !restored.review.moved)
  finishExchange(library.storage, pending)
  return true
}

module.exports = { reviewExchange, restoreExchange }
