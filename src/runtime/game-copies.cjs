'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const comet = require('../packages/comet.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { validNetwork } = require('../packages/identity.cjs')
const { directory, portable, readDirect } = require('../packages/files.cjs')
const { project } = require('../packages/project.cjs')
const { reviewedGame } = require('./package.cjs')
const { registration } = require('./local-games.cjs')
const { receiptKey } = require('../updates/receipts.cjs')
const { pendingExchange, requireIdle } = require('../updates/exchange-journal.cjs')
const { folderEntry } = require('./shops.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const maximum = 128

function validRecord(entry) {
  if (!entry || !gameID(entry.id) || !portable(entry.id) ||
      ![entry.manifest, entry.digest, entry.runtime].every(digest)) return false
  const keys = Object.keys(entry).length
  if (Object.hasOwn(entry, 'starter')) return keys === 5 && entry.id === comet.id && digest(entry.starter)
  if (Object.hasOwn(entry, 'direct')) return keys === 5 && digest(entry.direct)
  return digest(entry.shop) && digest(entry.source) &&
    (Object.hasOwn(entry, 'pin') ? keys === 7 && digest(entry.pin) : keys === 6)
}

function matchesReceipt(copy, record) {
  if (!validRecord(copy) || record.id !== copy.id || record.kind !== 'game' ||
      record.digest !== copy.manifest || record.content !== copy.digest) return false
  const key = receiptKey(record)
  if (record.channel === 'repository') return copy.direct === key
  return copy.pin === key && record.shopKey === copy.shop && record.listing === copy.source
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
  check((shop.channel === 'local' || folderEntry(shop, item)) && shop.items[item.id] === item &&
    item.kind === 'game' && item.folder &&
    !item.repository && !item.access && item.packageID === item.id && validNetwork(item.kind, item.details.network))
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
    requireIdle(this.storage)
    check(gameID(id) && portable(id))
    this.storage.checkCurrent()
    const ledger = this.records()
    check(ledger.size < maximum && !ledger.has(id))
    for (const current of ledger.values()) this.manifest(current)
  }

  // The installation receipt and the Home registration share one settings
  // write, immediately before making the staged manifest visible.
  withExport(record, runtime, previous, local) {
    if (!previous && !local) this.available(record.id)
    const ledger = this.records()
    if (local) {
      const original = ledger.get(record.id)
      check(!previous && record.channel === 'repository' && local.id === record.id &&
        original?.manifest === local.digest && original.digest === local.content && !original.direct && !original.pin)
    }
    if (previous) check(previous.channel === record.channel && matchesReceipt(ledger.get(record.id), previous))
    const key = receiptKey(record)
    const fields = record.channel === 'repository' ? { direct: key } :
      { shop: record.shopKey, source: record.listing, pin: key }
    const copy = { id: record.id, manifest: record.digest, digest: record.content, runtime, ...fields }
    check(matchesReceipt(copy, record))
    ledger.set(record.id, copy)
    const entries = [...ledger.values()]
    return { version: 1, entries, checksum: hash(JSON.stringify(entries)) }
  }

  without(id) {
    const ledger = this.records()
    check(ledger.delete(id))
    const entries = [...ledger.values()]
    return { version: 1, entries, checksum: hash(JSON.stringify(entries)) }
  }

  remember(record) {
    check(validRecord(record))
    this.manifest(record)
    this.reserve(record)
  }

  // Save immediately before the exclusive manifest link. If the link
  // fails, drop the reservation and leave unrelated settings untouched.
  reserve(record, write = () => this.storage.write()) {
    check(validRecord(record) && !record.pin && !record.direct)
    this.available(record.id)
    const entries = [...this.records().values(), record]
    const { values } = this.storage
    const before = values.gameCopies
    function restore() {
      if (before === undefined) delete values.gameCopies
      else values.gameCopies = before
    }
    values.gameCopies = { version: 1, entries, checksum: hash(JSON.stringify(entries)) }
    try {
      this.records()
      write(this.storage)
    } catch (error) {
      restore()
      throw error
    }
    return () => {
      restore()
      this.storage.write()
    }
  }

  verified(record) {
    const pending = pendingExchange(this.storage)
    check(pending?.kind !== 'game' || pending.id !== record.id)
    const snapshot = project(path.dirname(this.manifest(record)))
    // At launch, only this exact manifest and runtime subset enter the
    // renderer. The whole-tree digest belongs to the install review.
    if (record.id === comet.id && (record.starter || record.direct || record.pin)) {
      const receipt = require('../updates/receipts.cjs').receipts(this.storage).get(record.id)
      check(record.starter ? !receipt : comet.official(receipt) && matchesReceipt(record, receipt))
      comet.manifest(snapshot.game)
      check(snapshot.game.manifest === record.manifest && snapshot.fingerprint === record.runtime)
      return snapshot
    }
    const current = registration(snapshot)
    check(current.id === record.id && current.manifest === record.manifest && current.fingerprint === record.runtime)
    return snapshot
  }

  open(id) {
    this.storage.checkCurrent()
    const record = this.records().get(id)
    check(record)
    const { files } = this.verified(record)
    const game = reviewedGame(files, { reviewNetwork: true })
    if (id === comet.id && comet.reviewed(files)) return Object.freeze({ ...game, reviewedStarter: true })
    return game
  }
}

module.exports = { GameCopies, records, receipt, matchesReceipt }
