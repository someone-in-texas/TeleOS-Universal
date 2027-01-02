'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual: same } = require('node:util')
const { directory, info, local, readDirect, readLinkedEntry } = require('../packages/files.cjs')
const { tree, linkedTree } = require('../packages/tree.cjs')
const { pendingExchange, finishExchange, directoryKey, nodeKey, registrationKey } = require('../updates/exchange-journal.cjs')
const { channelOf, receiptBook } = require('../updates/receipts.cjs')
const { releaseInfo, manifestFor, limitFor } = require('../updates/manifest.cjs')
const { originals } = require('./game-grants.cjs')
const { matchesReceipt } = require('./game-copies.cjs')
const { noOtherCopy } = require('./library.cjs')

const reviews = new WeakMap()

function check(ok) {
  if (!ok) throw new Error('Keep the installation and its settings. Check the original files and receipt.')
}

// A staged-only entry can acquire the vacant final name. When two names
// exist, require exactly the same file with no third link. There is no
// overwrite, rename, fallback search or adoption of an unfamiliar file.
function entry(pending, staged, file) {
  const hidden = info(staged), visible = info(file)
  const both = !!hidden && !!visible
  check(hidden || visible)
  for (const stat of [hidden, visible]) {
    if (stat) check(stat.isFile() && stat.nlink === (both ? 2n : 1n) && nodeKey(stat) === pending.manifest)
  }
  const limit = limitFor(pending.kind)
  const bytes = both ? readLinkedEntry(file, staged, limit) : readDirect(hidden ? staged : file, limit)
  const details = releaseInfo(pending.kind, bytes)
  check(details.id === pending.id && details.digest === pending.entry)
  return { bytes, details, position: both ? 'both' : hidden ? 'staged' : 'published' }
}

function registration(library, pending) {
  const { storage, home, channels } = library
  const { id, kind, channel, folder } = pending
  const { book, recovery } = receiptBook(storage)
  const receipt = book.get(id), copy = library.copies.records().get(id)
  const archived = originals(storage).some(item => item.id === id)
  check(registrationKey(storage, id) === pending.metadata && !recovery.has(id) &&
    (!archived || channel === 'repository' && kind === 'game') &&
    !library.local.records().some(item => item.id === id) && !library.includesGame(id) &&
    !home.profiles.some(item => item.id === id) && !home.games.some(item => item.id === id))
  if (channel === 'direct') check(!receipt && !copy?.pin && !copy?.direct)
  else check(channels?.read && !channels.readOnly && receipt?.kind === kind && receipt.folder === folder &&
    receipt.digest === pending.entry && channelOf(receipt) === channel)
  if (kind === 'controller') check(!copy)
  else check(copy?.manifest === pending.entry && (!receipt || matchesReceipt(copy, receipt)))
  return { receipt, copy }
}

// The previous download was already approved and reserved in this
// library. Rebuild the review solely from the inactive bytes and record.
// A receipt supplies no permission to call a shop or repository here.
function inspect(library, catalog) {
  const { storage, channels } = library
  storage.checkCurrent()
  const pending = pendingExchange(storage)
  check(pending?.format === 2)
  const { kind, id, folder, channel, name } = pending
  const { receipt, copy } = registration(library, pending)
  const root = kind === 'game' ? storage.cartridgeFolder() : storage.controllerFolder()
  const target = path.join(root, folder), staged = path.join(root, name)
  const file = path.join(target, manifestFor(kind))
  function current() {
    check(directoryKey(directory(root)) === pending.root && directoryKey(directory(target)) === pending.candidate &&
      !info(path.join(target, '.git')) && (!channels || channels.read(target) === channel))
    return entry(pending, staged, file)
  }
  const { bytes, details, position } = current()
  const { title, version, network } = details
  check(!receipt || (version ?? null) === receipt.version && network === receipt.network)
  check(noOtherCopy(storage, id, target))
  if (kind === 'controller') {
    const entries = fs.opendirSync(target)
    try {
      check(title === folder && (position === 'staged' || entries.readSync()?.name === path.basename(file)) &&
        !entries.readSync())
    } finally { entries.closeSync() }
    catalog.checkReplacement(bytes, target, pending)
  } else {
    const digest = position === 'both' ? linkedTree(target, staged) :
      tree(target, { strict: true, manifest: position === 'staged' ? staged : undefined }).digest
    check(digest === copy.digest)
  }
  storage.checkCurrent()
  check(current().position === position && pendingExchange(storage).checksum === pending.checksum)
  const review = Object.freeze({ publication: true, kind, id, title, version, network,
    source: receipt?.source, revision: receipt?.commit.slice(0, 7) })
  return { pending, review, position, staged, file, target, root }
}

function reviewPublication(library, catalog) {
  const { pending, review, position } = inspect(library, catalog)
  reviews.set(review, { library, catalog, channels: library.channels, checksum: pending.checksum, position })
  return review
}

function finishPublication(review, library, catalog, confirm) {
  const expected = reviews.get(review)
  check(reviews.delete(review) && expected.library === library && expected.catalog === catalog &&
    expected.channels === library.channels)
  if (confirm(review) !== true) return false
  const state = inspect(library, catalog)
  const { pending, position, staged, file, target, root } = state
  check(expected.checksum === pending.checksum && expected.position === position && same(review, state.review))
  if (position === 'staged') fs.linkSync(staged, file)
  if (position !== 'published') {
    check(directoryKey(directory(root)) === pending.root && directoryKey(directory(target)) === pending.candidate &&
      entry(pending, staged, file).position === 'both' && nodeKey(local(staged)) === pending.manifest)
    fs.unlinkSync(staged)
    const final = inspect(library, catalog)
    check(final.position === 'published' && final.pending.checksum === pending.checksum)
  }
  finishExchange(library.storage, pending)
  return true
}

module.exports = { reviewPublication, finishPublication }
