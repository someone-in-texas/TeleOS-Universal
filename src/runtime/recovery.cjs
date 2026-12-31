'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { directory, info, readDirect, readLocked } = require('../packages/files.cjs')
const { tree } = require('../packages/tree.cjs')
const { manifestFor, limitFor } = require('../updates/manifest.cjs')
const { recoveryMatches } = require('../updates/source-channel.cjs')
const { channelOf, receiptBook, receiptKey, localKey, follows } = require('../updates/receipts.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the recovery folder and saved receipts')
}

function read(file, limit, digest) {
  const bytes = readDirect(file, limit)
  check(createHash('sha256').update(bytes).digest('hex') === digest)
  return bytes
}

// Only the XML file belongs to a mapping. A cartridge also owns its full
// reviewed tree, including empty directories and non-runtime files.
function checkCopy(folder, original, channels, channel) {
  const stat = directory(folder)
  check(!info(path.join(folder, '.git')) && channels.read(folder) === channel)
  const entry = manifestFor(original.kind)
  const limit = limitFor(original.kind)
  if (original.kind === 'game') {
    read(path.join(folder, entry), limit, original.digest)
    check(tree(folder, { strict: true, byteLimit: 48 * 1024 ** 2 }).digest === original.content)
  } else readLocked(folder, { [entry]: original.digest }, limit)
  directory(folder, stat)
}

// Resolve a desktop reveal from the active library, never a path from
// a listing or a renderer. The original package stays offline. These
// checks identify it for inspection only and grant no restore authority.
function previousCopy(library, item) {
  const { storage, channels } = library
  storage.checkCurrent()
  const { book, recovery } = receiptBook(storage)
  const current = book.get(item.id), saved = recovery.get(item.id)
  check(saved && saved.version === item.previous && current.kind === item.kind &&
    current.commit === item.commit && current.digest === item.digest && current.source === item.source)
  const root = current.xmlOnly ? storage.controllerFolder() : storage.cartridgeFolder()
  const base = directory(root)
  const shelf = path.join(root, saved.name)
  const parent = directory(shelf)
  const note = read(path.join(shelf, '.receipts.json'), 65536, saved.metadata)
  const { format, before, after, move } = JSON.parse(note)
  const old = format === 2 ? before.local : before.receipt
  check(receiptKey(after.receipt) === saved.after && old.version === saved.version)
  if (format === 2) check(!before.receipt && localKey(old, current) === saved.before)
  else check(!before.local && receiptKey(old) === saved.before &&
    (format === 3 ? recoveryMatches(old, current, move) : format === 1 && !move && follows(old, current)))
  const folder = path.join(shelf, current.folder)
  const original = directory(folder)
  check(base.dev === parent.dev && original.dev === parent.dev && !info(path.join(shelf, '.previous')))
  checkCopy(folder, old, channels, format === 2 ? 'direct' : channelOf(old))
  directory(root, base)
  directory(shelf, parent)
  directory(folder, original)
  storage.checkCurrent()
  return folder
}

module.exports = { previousCopy, checkCopy }
