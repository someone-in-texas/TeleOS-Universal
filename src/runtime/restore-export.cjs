'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual: same } = require('node:util')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { directoryKey, pendingExchange, finishExchange } = require('../updates/exchange-journal.cjs')
const { releaseInfo, manifestFor, limitFor } = require('../updates/manifest.cjs')
const { recoveryMatches } = require('../updates/source-channel.cjs')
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
  const { format, before, after, move } = JSON.parse(bytes)
  const local = format === 2
  const original = local ? before.local : before.receipt
  const next = after.receipt
  const installed = receipts(library.storage).get(id)
  check(receiptKey(next) && next.kind === kind && next.id === id && next.folder === folder)
  if (local) check(!installed && !before.receipt && localKey(original, next))
  else check(!before.local && same(installed, original) &&
    (format === 3 ? recoveryMatches(original, next, move) : format === 1 && !move && follows(original, next)))
  const copy = library.copies.records().get(id)
  check(same(before.copy, copy))
  if (kind === 'game') {
    check(matchesReceipt(after.copy, next) && (local ?
      copy?.manifest === original.digest && copy.digest === original.content && !copy.pin && !copy.direct :
      matchesReceipt(copy, original)))
  } else check(!copy && !after.copy)
  return { original, next, local }
}

// A stopped three-rename exchange can leave either participant under
// .previous. Accept exactly two folders, bound to the journal below.
function positions(live, backup, shelf) {
  const held = path.join(shelf, '.previous')
  const a = !!info(live), b = !!info(backup)
  if (!info(held)) {
    check(a && b)
    return { first: live, second: backup }
  }
  check(a !== b)
  return a ? { first: live, second: held, gap: 'backup' } :
    { first: held, second: backup, gap: 'live' }
}

function inspect(library, catalog) {
  const { storage, channels } = library
  storage.checkCurrent()
  const pending = pendingExchange(storage)
  check(pending?.format === 1 && channels?.read && channels.exchange)
  const { kind, folder, name, id } = pending
  const root = kind === 'game' ? storage.cartridgeFolder() : storage.controllerFolder()
  const shelf = path.join(root, name)
  const parent = directory(root), hidden = directory(shelf)
  check(directoryKey(parent) === pending.root && directoryKey(hidden) === pending.recovery &&
    !info(path.join(shelf, '.git')))
  const { original, next, local } = copies(library, pending, shelf)
  const live = path.join(root, folder), backup = path.join(shelf, folder)
  const { first, second, gap } = positions(live, backup, shelf)
  const current = directory(first), saved = directory(second)
  const swapped = directoryKey(current) === pending.candidate
  check((!gap || channels.settle) && [current, saved, hidden].every(stat => stat.dev === parent.dev) &&
    directoryKey(swapped ? saved : current) === pending.original &&
    directoryKey(swapped ? current : saved) === pending.candidate && (!local || channels.undoAdoption))
  check(noOtherCopy(storage, id, live) && !library.local.records().some(entry => entry.id === id))
  const old = swapped ? second : first
  checkCopy(old, original, channels, local ? 'direct' : channelOf(original))
  checkCopy(swapped ? first : second, next, channels, channelOf(next))
  const manifest = readDirect(path.join(old, manifestFor(kind)), limitFor(kind))
  const details = releaseInfo(kind, manifest)
  check(details.id === id && details.digest === original.digest && (details.version ?? null) === original.version)
  if (kind === 'controller') catalog.checkReplacement(manifest, live, original)
  directory(root, parent)
  directory(shelf, hidden)
  directory(first, current)
  directory(second, saved)
  check(positions(live, backup, shelf).gap === gap)
  storage.checkCurrent()
  const review = Object.freeze({ id, kind, moved: old !== live, title: details.title, source: original.source,
    version: original.version, candidateVersion: next.version,
    revision: original.commit?.slice(0, 7), candidateRevision: next.commit.slice(0, 7) })
  return { review, pending, local, channels, live, backup, current, saved, swapped, gap }
}

// The only choice offered is the version that still owns the receipt.
// No renderer path, uncommitted release, network check or new grant.
function reviewExchange(library, catalog) {
  const { review, pending, channels, gap, swapped } = inspect(library, catalog)
  reviewed.set(review, { library, catalog, channels, gap, swapped, checksum: pending.checksum })
  return review
}

function restoreExchange(review, library, catalog, confirm) {
  const expected = reviewed.get(review)
  check(reviewed.delete(review) && expected.library === library && expected.catalog === catalog &&
    expected.channels === library.channels)
  if (confirm(review) !== true) return false
  let state = inspect(library, catalog)
  const { local, channels, pending, live, backup, gap, swapped } = state
  check(pending.checksum === expected.checksum && same(state.review, review) &&
    gap === expected.gap && swapped === expected.swapped)
  if (gap) {
    const mode = !local ? 'exchange' : swapped ? 'undo-adoption' : 'adopt'
    try {
      channels.settle(mode, gap, live, backup, state.current, state.saved)
    } catch { /* Check actual positions before any exchange. */ }
    state = inspect(library, catalog)
    check(!state.gap && state.swapped === swapped && state.pending.checksum === pending.checksum)
  }
  if (swapped) {
    const { current, saved } = state
    try {
      if (local) channels.undoAdoption(live, backup, current, saved)
      else channels.exchange(live, backup, current, saved)
    } catch { /* A response can be lost after a successful swap. Verify both results below. */ }
  }
  const restored = inspect(library, catalog)
  check(restored.pending.checksum === pending.checksum && !restored.gap && !restored.swapped)
  finishExchange(library.storage, pending)
  return true
}

module.exports = { reviewExchange, restoreExchange }
