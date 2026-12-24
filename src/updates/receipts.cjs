'use strict'
const { createHash } = require('node:crypto')
const { identity, packageInfo } = require('./check.cjs')
const { packageVersion, compareVersions } = require('../packages/identity.cjs')
const { mediaPath } = require('../packages/listing.cjs')
const { portable } = require('../packages/files.cjs')
const { verifiedTag } = require('./releases.cjs')
const { reviewPin } = require('./approvals.cjs')

const maximum = 256
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const fields = ['id', 'kind', 'folder', 'source', 'owner', 'repository', 'branch', 'commit', 'subdirectory',
  'version', 'tag', 'minimum', 'policy', 'network', 'digest', 'xmlOnly', 'shopKey', 'listing', 'catalog', 'payload', 'content']

function check(ok) {
  if (!ok) throw new Error('Check the original shop receipt for this package')
}

function validate(row) {
  check(row && Object.keys(row).length === fields.length && fields.every(key => Object.hasOwn(row, key)))
  identity(row)
  packageInfo({ ...row, policy: row.policy ?? undefined, minimum: row.minimum ?? undefined })
  packageVersion(row.version)
  check(portable(row.folder) && row.network === 'offline' && [row.shopKey, row.listing,
    row.catalog, row.payload, row.content].every(digest))
  check(row.xmlOnly === (row.kind === 'controller') && (row.xmlOnly ?
    row.payload === row.digest && row.content === row.digest : row.kind === 'game' && row.folder === row.id))
  if (row.subdirectory !== null) check(mediaPath(row.subdirectory) === row.subdirectory)
  // A transition away from release policy still requires a published
  // version and binds its tag for the next source check.
  if (row.policy === 'release' || row.tag !== null) {
    verifiedTag({ name: row.tag, commit: row.commit }, row.commit, row.version)
  }
}

// Keep verified transport identity, the approved Git tree descriptor,
// and the digest of the host's visible export separate. A package's XML
// upstream is never the source of a pinned receipt.
function exportReceipt(event, content, installed) {
  const review = reviewPin(event, installed)
  const { id, kind, xmlOnly, key: listing, catalog, pin: { shopKey } } = review
  const { source, owner, repository, branch, commit, version, network, digest, title, payload,
    policy, minimum, subdirectory, tag } = event.release
  const result = { id, kind, folder: installed?.folder ?? (xmlOnly ? title : id), source, owner, repository, branch, commit,
    subdirectory: subdirectory ?? null, version, tag: tag?.name ?? null, minimum: minimum ?? null,
    policy: policy ?? null, network, digest, xmlOnly, shopKey, listing, catalog, payload, content }
  validate(result)
  return Object.freeze(result)
}

function receiptKey(record) {
  validate(record)
  return hash(fields.map(key => record[key]))
}

function ledger(entries) {
  check(Array.isArray(entries) && entries.length <= maximum)
  const result = new Map(), folders = new Set()
  for (const record of entries) {
    validate(record)
    const name = record.kind + '/' + record.folder.normalize().toLowerCase()
    check(!result.has(record.id) && !folders.has(name))
    folders.add(name)
    result.set(record.id, Object.freeze({ ...record }))
  }
  return result
}

// Store a generated directory name relative to the library. The receipt
// and recovery metadata must be saved in the same write as the switch.
function recoveryIndex(book, entries) {
  check(Array.isArray(entries) && entries.length <= book.size)
  const recovery = new Map(), names = new Set()
  for (const item of entries) {
    const { id, name, version, metadata, before, after } = item
    const current = book.get(id)
    check(current && Object.keys(item).length === 6 && !recovery.has(id) && !names.has(name) &&
      typeof name === 'string' && /^\.teleos-recovery-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(name) &&
      digest(metadata) && digest(before) && before !== after && after === receiptKey(current) &&
      compareVersions(version, current.version) < 0)
    recovery.set(id, Object.freeze({ ...item }))
    names.add(name)
  }
  return recovery
}

function receiptBook(storage) {
  const { shopReceipts: saved, shopReceiptsInitialized: initialized } = storage.values
  if (saved === undefined && initialized === undefined) return { book: new Map(), recovery: new Map() }
  check(initialized === true && (saved?.format === 1 || saved?.format === 2))
  const { entries, format, checksum } = saved
  const previous = format === 2 ? saved.recovery : []
  check(Object.keys(saved).length === (format === 1 ? 3 : 4) && Array.isArray(entries) &&
    checksum === hash(format === 1 ? entries : [entries, previous]))
  const book = ledger(entries)
  return { book, recovery: recoveryIndex(book, previous) }
}

function receipts(storage) { return receiptBook(storage).book }

function follows(previous, record) {
  return previous.commit !== record.commit && compareVersions(previous.version, record.version) < 0 &&
    previous.source.toLowerCase() === record.source.toLowerCase() &&
    ['id', 'kind', 'folder', 'owner', 'repository', 'branch', 'subdirectory', 'shopKey', 'listing']
      .every(key => previous[key] === record[key])
}

// First installs reserve before linking. Replacements commit only after
// verifying the exchanged directories. Both ledgers share one write.
function reserveReceipt(storage, record, copies, previous, backup) {
  storage.checkCurrent()
  check(record.xmlOnly === (copies === undefined))
  const { book, recovery } = receiptBook(storage)
  if (previous) {
    check(receiptKey(book.get(record.id)) === receiptKey(previous) && follows(previous, record))
    check(backup?.id === record.id && backup.before === receiptKey(previous) && backup.version === previous.version)
    recovery.set(record.id, backup)
  } else check(!book.has(record.id) && !backup)
  book.set(record.id, record)
  const entries = [...book.values()]
  ledger(entries)
  const saved = [...recovery.values()]
  recoveryIndex(book, saved)
  const { values } = storage
  const before = { shopReceipts: values.shopReceipts, shopReceiptsInitialized: values.shopReceiptsInitialized,
    gameCopies: values.gameCopies }
  function restore() {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete values[key]
      else values[key] = value
    }
  }
  values.shopReceipts = saved.length ?
    { format: 2, entries, recovery: saved, checksum: hash([entries, saved]) } :
    { format: 1, entries, checksum: hash(entries) }
  values.shopReceiptsInitialized = true
  if (copies) values.gameCopies = copies
  try { storage.write() } catch (error) {
    restore()
    throw error
  }
  return () => {
    restore()
    storage.write()
  }
}

module.exports = { exportReceipt, receiptKey, receipts, receiptBook, reserveReceipt, follows }
