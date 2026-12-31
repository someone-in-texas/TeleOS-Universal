'use strict'
const { createHash } = require('node:crypto')
const { identity, packageInfo } = require('./check.cjs')
const { packageVersion, compareVersions } = require('../packages/identity.cjs')
const { mediaPath } = require('../packages/listing.cjs')
const { portable } = require('../packages/files.cjs')
const { verifiedTag } = require('./releases.cjs')
const { reviewPin } = require('./approvals.cjs')
const { reviewRepository, fromReceipt } = require('./repository.cjs')
const { validCommit } = require('./history.cjs')
const { offers } = require('./resolver.cjs')
const { requireIdle } = require('./exchange-journal.cjs')

const maximum = 256
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const fields = ['id', 'kind', 'folder', 'source', 'owner', 'repository', 'branch', 'commit', 'subdirectory',
  'version', 'tag', 'minimum', 'policy', 'network', 'digest', 'xmlOnly', 'shopKey', 'listing', 'catalog', 'payload', 'content']

const repositoryFields = ['channel', 'id', 'kind', 'folder', 'source', 'owner', 'repository', 'branch', 'commit',
  'version', 'tag', 'minimum', 'policy', 'selection', 'network', 'digest', 'xmlOnly', 'payload', 'content']
const privateFields = [...repositoryFields, 'privateSource']

function receiptFields(row) {
  if (!Object.hasOwn(row, 'privateSource')) return row.channel === 'repository' ? repositoryFields : fields
  check(row.channel === 'repository' && row.privateSource === true)
  return privateFields
}

function check(ok) {
  if (!ok) throw new Error('Check the original installation receipt for this package')
}

function channelOf(row) {
  check(row && (row.channel === undefined || row.channel === 'repository'))
  return row.channel ?? 'pinned'
}

function priorVersion(value) {
  return value === null || (typeof value === 'string' && value.length > 0 && value.length <= 32 &&
    !/[\p{Cc}\p{Cf}]/u.test(value))
}

function validate(row) {
  const direct = channelOf(row) === 'repository'
  const keys = receiptFields(row)
  check(Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key) && row[key] !== undefined))
  identity(row)
  packageInfo({ ...row, version: row.version ?? undefined, policy: row.policy ?? undefined, minimum: row.minimum ?? undefined })
  check(portable(row.folder) && digest(row.payload) && digest(row.content))
  check(row.xmlOnly === (row.kind === 'controller') && (row.xmlOnly ?
    row.payload === row.digest && row.content === row.digest : row.kind === 'game' && row.folder === row.id))
  if (direct) {
    check([null, 'commit', 'version', 'release'].includes(row.selection) && priorVersion(row.version))
    if (row.selection === 'version') packageVersion(row.version)
    if (row.selection === 'release') verifiedTag({ name: row.tag, commit: row.commit }, row.commit, row.version)
    else check(row.tag === null)
    return
  }
  packageVersion(row.version)
  check([row.shopKey, row.listing, row.catalog].every(digest))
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
function reviewExport(event, installed) {
  const channel = channelOf(event.release)
  check(channel === 'repository' || !Object.hasOwn(event.release, 'privateSource'))
  check(!installed || channelOf(installed) === channel)
  return channel === 'repository' ? reviewRepository(event, installed) : reviewPin(event, installed)
}

function exportReceipt(event, content, installed, local) {
  const review = reviewExport(event, installed)
  if (local) check(event.shared && !installed && local.digest === event.shared.current.digest &&
    local.network === event.shared.current.network &&
    local.observed === (event.shared.current.commit ?? null))
  const { id, kind, xmlOnly } = review
  const { source, owner, repository, branch, commit, version, network, digest, title, payload,
    policy, minimum, subdirectory, tag } = event.release
  const result = { id, kind, folder: installed?.folder ?? local?.folder ?? (xmlOnly ? title : id),
    source, owner, repository, branch, commit,
    version: version ?? null, tag: tag?.name ?? null, minimum: minimum ?? null,
    policy: policy ?? null, network, digest, xmlOnly, payload, content }
  if (review.channel === 'repository') {
    result.channel = 'repository'
    if (event.release.privateSource) result.privateSource = true
    result.selection = installed ? installed.policy : event.shared ? (event.shared.current.policy ?? null) : result.policy
  } else {
    result.subdirectory = subdirectory ?? null
    result.shopKey = review.pin.shopKey
    result.listing = review.key
    result.catalog = review.catalog
  }
  validate(result)
  if (local) localKey(local, result)
  return Object.freeze(result)
}

// A recovery record for an unmarked folder describes its own declaration
// and files. An observed upstream commit is only an update comparison.
// It cannot become an installation receipt or a trusted source.
function localKey(row, record) {
  const keys = ['id', 'kind', 'folder', 'source', 'network', 'version', 'policy', 'minimum',
    'observed', 'digest', 'content']
  validate(record)
  check(record.channel === 'repository' && !record.privateSource && Object.keys(row).length === keys.length &&
    keys.every(key => Object.hasOwn(row, key) && row[key] !== undefined) &&
    ['id', 'kind', 'folder', 'source'].every(key => row[key] === record[key]) &&
    row.policy === record.selection && (row.observed === null ||
      row.policy === 'commit' && validCommit(row.observed)) && digest(row.content) &&
    (!record.xmlOnly || row.content === row.digest))
  const old = { ...row, version: row.version ?? undefined, policy: row.policy ?? undefined,
    minimum: row.minimum ?? undefined, commit: row.observed ?? undefined }
  packageInfo(old)
  check(offers(old, fromReceipt(record)))
  return hash(['shared', ...keys.map(key => row[key])])
}

function receiptKey(record) {
  validate(record)
  const keys = receiptFields(record)
  return hash(keys.map(key => record[key]))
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
      priorVersion(version))
    if (current.channel !== 'repository' || ['release', 'version'].includes(current.selection)) {
      check(compareVersions(version, current.version) < 0)
    }
    recovery.set(id, Object.freeze({ ...item }))
    names.add(name)
  }
  return recovery
}

function receiptBook(storage) {
  const { shopReceipts: saved, shopReceiptsInitialized: initialized } = storage.values
  if (saved === undefined && initialized === undefined) return { book: new Map(), recovery: new Map() }
  check(initialized === true && [1, 2, 3, 4].includes(saved?.format))
  const { entries, format, checksum } = saved
  const previous = format === 1 ? [] : saved.recovery
  check(Object.keys(saved).length === (format === 1 ? 3 : 4) && Array.isArray(entries) &&
    checksum === hash(format === 1 ? entries : [entries, previous]))
  check(entries.some(row => row.channel === 'repository') === (format >= 3))
  check(entries.some(row => row.privateSource === true) === (format === 4))
  const book = ledger(entries)
  return { book, recovery: recoveryIndex(book, previous) }
}

function receipts(storage) { return receiptBook(storage).book }

function follows(previous, record) {
  if (channelOf(previous) !== channelOf(record) || previous.commit === record.commit ||
      previous.privateSource !== record.privateSource ||
      previous.source.toLowerCase() !== record.source.toLowerCase() ||
      !['id', 'kind', 'folder', 'owner', 'repository', 'branch', 'subdirectory', 'shopKey', 'listing']
        .every(key => previous[key] === record[key])) return false
  if (record.channel === 'repository') {
    return record.selection === previous.policy && offers(fromReceipt(previous), fromReceipt(record))
  }
  return compareVersions(previous.version, record.version) < 0
}

// First installs reserve before linking. Replacements commit only after
// verifying the exchanged directories. Both ledgers share one write.
function reserveReceipt(storage, record, copies, { previous, backup, local, decision, write = () => storage.write() } = {}) {
  requireIdle(storage)
  storage.checkCurrent()
  check(record.xmlOnly === (copies === undefined))
  const { book, recovery } = receiptBook(storage)
  if (local) {
    check(!previous && !book.has(record.id) && backup?.id === record.id &&
      backup.before === localKey(local, record) && backup.version === local.version)
    recovery.set(record.id, backup)
  } else if (previous) {
    check(receiptKey(book.get(record.id)) === receiptKey(previous))
    if (decision !== undefined) require('../runtime/source-review.cjs').migrationProof(decision, previous, record, true)
    else check(follows(previous, record))
    check(backup?.id === record.id && backup.before === receiptKey(previous) && backup.version === previous.version)
    recovery.set(record.id, backup)
  } else check(!book.has(record.id) && !backup)
  book.set(record.id, record)
  return storeBook(storage, book, recovery, copies, write)
}

// Unregister one installed copy without disturbing any other entry,
// recovery point or progress. Retain previous package files on disk.
function forgetReceipt(storage, id, copies) {
  requireIdle(storage)
  storage.checkCurrent()
  const { book, recovery } = receiptBook(storage)
  check(!copies.entries.some(entry => entry.id === id))
  if (book.has(id)) {
    check(book.get(id).kind === 'game')
    book.delete(id)
    recovery.delete(id)
    return storeBook(storage, book, recovery, copies, () => storage.write())
  }
  const before = storage.values.gameCopies
  storage.values.gameCopies = copies
  try { storage.write() } catch (error) {
    storage.values.gameCopies = before
    throw error
  }
}

function storeBook(storage, book, recovery, copies, write) {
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
  const format = entries.some(row => row.privateSource === true) ? 4 :
    entries.some(row => row.channel === 'repository') ? 3 : saved.length ? 2 : 1
  values.shopReceipts = format > 1 ?
    { format, entries, recovery: saved, checksum: hash([entries, saved]) } :
    { format: 1, entries, checksum: hash(entries) }
  values.shopReceiptsInitialized = true
  if (copies) values.gameCopies = copies
  try { write(storage) } catch (error) {
    restore()
    throw error
  }
  return () => {
    restore()
    storage.write()
  }
}

module.exports = { channelOf, reviewExport, exportReceipt, receiptKey, localKey, receipts, receiptBook, reserveReceipt, forgetReceipt, follows }
