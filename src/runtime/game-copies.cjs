'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { directory, portable, readDirect } = require('../packages/files.cjs')
const { project } = require('../packages/project.cjs')
const { reviewedGame } = require('./package.cjs')
const { registration } = require('./local-games.cjs')
const { receiptKey } = require('../updates/receipts.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const maximum = 128

function validRecord(entry) {
  return !!entry && (Object.hasOwn(entry, 'pin') ? Object.keys(entry).length === 7 && digest(entry.pin)
    : Object.keys(entry).length === 6) && gameID(entry.id) && portable(entry.id) &&
    [entry.shop, entry.source, entry.manifest, entry.digest, entry.runtime].every(digest)
}

// Receipts outlive the shop, which can be edited, moved or removed. A
// receipt identifies one copy only. It grants no update or network rights.
function records(storage) {
  const value = storage.values.gameCopies
  if (value === undefined) return new Map()
  check(value?.version === 1 && Object.keys(value).length === 3 && Array.isArray(value.entries) &&
    value.entries.length <= maximum && value.checksum === hash(JSON.stringify(value.entries)))
  const result = new Map()
  for (const entry of value.entries) {
    check(validRecord(entry) && !result.has(entry.id))
    result.set(entry.id, entry)
  }
  return result
}

function receipt(shop, item, digest, runtime) {
  check(shop.channel === 'local' && shop.items[item.id] === item && item.kind === 'game' && item.folder &&
    !item.repository && !item.access && item.packageID === item.id && item.details.network === 'offline')
  return Object.freeze({ id: item.id, shop: shop.key, source: hash(item.entryID),
    manifest: item.details.manifest, digest, runtime })
}

class GameCopies {
  constructor(storage) { this.storage = storage }

  records() { return records(this.storage) }

  manifest(record) {
    check(validRecord(record))
    const root = this.storage.cartridgeFolder()
    const folder = path.join(root, record.id)
    directory(folder)
    const file = path.join(folder, 'cartridge.xml')
    check(hash(readDirect(file, 8 * 1024 ** 2)) === record.manifest)
    return file
  }

  available(id) {
    check(gameID(id) && portable(id))
    this.storage.checkCurrent()
    const ledger = this.records()
    check(ledger.size < maximum && !ledger.has(id))
    for (const current of ledger.values()) this.manifest(current)
  }

  // The pinned receipt and the Home registration share one settings
  // write, immediately before making the staged manifest visible.
  withExport(pin, runtime, previous) {
    if (!previous) this.available(pin.id)
    const ledger = this.records()
    if (previous) check(previous.id === pin.id && ledger.get(pin.id)?.pin === receiptKey(previous))
    const copy = { id: pin.id, shop: pin.shopKey, source: pin.listing, manifest: pin.digest,
      digest: pin.content, runtime, pin: receiptKey(pin) }
    check(pin.kind === 'game' && validRecord(copy))
    ledger.set(pin.id, copy)
    const entries = [...ledger.values()]
    return { version: 1, entries, checksum: hash(JSON.stringify(entries)) }
  }

  remember(record) {
    check(validRecord(record) && !record.pin)
    this.available(record.id)
    this.manifest(record)
    const entries = [...this.records().values(), record]
    const { values } = this.storage
    const before = values.gameCopies
    values.gameCopies = { version: 1, entries, checksum: hash(JSON.stringify(entries)) }
    try {
      this.records()
      this.storage.write()
    } catch (error) {
      if (before === undefined) delete values.gameCopies
      else values.gameCopies = before
      throw error
    }
  }

  verified(record) {
    const snapshot = project(path.dirname(this.manifest(record)))
    // At launch, only this exact manifest and runtime subset enter the
    // renderer. The whole-tree digest belongs to the install review.
    const current = registration(snapshot)
    check(current.id === record.id && current.manifest === record.manifest && current.fingerprint === record.runtime)
    return snapshot
  }

  open(id) {
    this.storage.checkCurrent()
    const record = this.records().get(id)
    check(record)
    return reviewedGame(this.verified(record).files)
  }
}

module.exports = { GameCopies, records, receipt }
