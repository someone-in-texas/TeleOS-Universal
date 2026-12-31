'use strict'
const { createHash, randomBytes } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { limit } = require('../packages/subscription.cjs')
const { shopKey } = require('../updates/approvals.cjs')
const { independent, checkedRevision, reviewStorefront } = require('../updates/storefront.cjs')
const { maximum } = require('../updates/shop-media.cjs')
const { encodeHistory, readRecords, historyLimit, rememberListing } = require('../updates/shop-history.cjs')
const { accepting } = require('../updates/source-history.cjs')
const { resolvePreview } = require('../updates/preview.cjs')
const { contentCache } = require('./catalog-cache.cjs')
const { publicView, lookupEntry } = require('./shops.cjs')
const { resetPublic, publicSlots, retireApprovals } = require('./shop-permissions.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
const time = value => Number.isSafeInteger(value) && value >= 0 && value < 8640000000000000
function check(ok) {
  if (!ok) throw new Error('Check the saved public shops and try again')
}

function records(raw) {
  if (raw === undefined) return []
  const { format, entries, checksum } = raw
  check(format === 1 && Object.keys(raw).length === 3 && Array.isArray(entries) && entries.length <= limit &&
    checksum === hash(JSON.stringify(entries)))
  const sources = new Set(), repos = new Set()
  return entries.map(record => {
    const { history, checked, instance } = record
    const revision = checkedRevision(record.revision)
    const source = independent(revision.source).identity
    check(Object.keys(record).length === (instance === undefined ? 3 : 4) && time(checked) &&
      (instance === undefined || (typeof instance === 'string' && /^[a-f0-9]{64}$/.test(instance))) &&
      typeof history === 'string' &&
      /^[a-f0-9]{64}$/.test(history) && !sources.has(source) && !repos.has(revision.repository))
    sources.add(source)
    repos.add(revision.repository)
    return Object.freeze({ revision, history, checked, ...(instance && { instance }) })
  })
}

function serialize(rows) {
  const entries = Array.from(rows.values(), row => row.record)
  const value = { format: 1, entries, checksum: hash(JSON.stringify(entries)) }
  records(value)
  return value
}

// Settings select the accepted revisions. Listing history has its own
// immutable file so losing artwork does not erase a package's identity.
// A missing history permits offline removal only, never a blind refresh.
class PublicShops {
  #storage
  #publish
  #canAdd
  #cache
  #histories
  #rows = new Map()
  #saved
  #blocked = false
  #closed = false
  #working = false
  #pending
  reader = null

  constructor(storage, publish, canAdd) {
    this.#storage = storage
    this.#publish = publish
    this.#canAdd = canAdd
    const folder = () => storage.publicShopFolder()
    this.#cache = contentCache(folder, maximum)
    this.#histories = contentCache(folder, historyLimit)
    this.#saved = structuredClone(storage.values.publicShops)
    try {
      for (const record of records(this.#saved)) {
        const { revision, history: digest } = record
        const key = shopKey(revision)
        let history, sources, view
        try {
          const saved = readRecords(revision, this.#histories.read(digest), digest)
          history = saved.history
          sources = saved.sources
          view = publicView({ revision, history, sources }, this.#cache.read(revision.contents))
        } catch { /* Keep the saved identity available for repair or removal. */ }
        this.#rows.set(key, { record, history, sources, view, store: this.#handle(key) })
      }
    } catch {
      this.#blocked = true
      this.#rows.clear()
    }
  }

  get blocked() { return this.#blocked || this.#closed }
  get working() { return this.#working }
  get size() { return this.#rows.size }

  *displays() {
    for (const [key, { record, history, view }] of this.#rows) {
      const { id, name, version, policy, source, owner, repository, branch, commit } = record.revision
      yield { descriptor: { id, name, key, version, policy, source, owner, repository, branch, commit,
        available: !!view, repairable: !!history, checked: record.checked }, view }
    }
  }

  store(key) { return this.#rows.get(key)?.store }

  // The handle belongs to one subscription lifetime. Removal invalidates
  // even an old caller holding an identical source and catalog digest.
  #handle(key) {
    const library = this
    const current = () => {
      const row = this.#rows.get(key)
      if (row?.store === handle && !this.blocked) return row
    }
    const handle = Object.freeze({
      key,
      get shop() { return current()?.view?.shop },
      get revision() { return current()?.record.revision },
      get instance() { return current()?.record.instance },
      get checked() { return current()?.record.checked ?? 0 },
      get blocked() { return !this.shop },
      get repairable() { return !!current()?.history },
      get working() { return library.working },
      get reader() { return library.reader },
      check(shop) { check(shop); library.#files(current(), shop) },
      async verify(shop, options) {
        check(shop)
        return library.#run(options, () => library.#refresh(current(), options, shop))
      },
      acceptSource(shop, item, decision, options) {
        return library.#run(options, () => {
          const row = current()
          library.#files(row, shop)
          const { change, spec, release } = require('./source-review.cjs').claimListing(shop, item, decision)
          const { revision, checked } = row.record
          const sources = accepting(row.sources, change)
          // Metadata alone may be reviewed in a window for a gated game.
          // The catalog retains the gate. No install spec is ever created.
          const history = rememberListing(row.history, { ...spec, access: undefined }, release)
          const cache = { digest: revision.contents, bytes: library.#cache.read(revision.contents) }
          library.#accept(row, { revision, history, sources, cache }, { ...options, now: () => checked })
          return handle.shop
        })
      },
      identify(shop, item, options) {
        return library.#run(options, () => library.#identify(current(), shop, item, options))
      },
      refresh(options) {
        return library.#run(options, () => library.#refresh(current(), options))
      }
    })
    return handle
  }

  #current() {
    check(!this.blocked)
    this.#storage.checkCurrent()
    check(isDeepStrictEqual(this.#storage.values.publicShops, this.#saved))
  }

  #files(row, shop) {
    this.#current()
    check(row && row.history && row.view?.shop === shop)
    const { revision, history } = row.record
    check(hash(this.#histories.read(history)) === history)
    if (shop) check(hash(this.#cache.read(revision.contents)) === revision.contents)
  }

  #live(options) {
    const { signal, active } = options
    signal?.throwIfAborted()
    check(active() && !this.blocked && typeof this.reader === 'function')
    this.#current()
  }

  async #run(options, work) {
    check(!this.#working)
    this.#live(options)
    this.#working = true
    try { return await work() } finally { this.#working = false }
  }

  #available(source, revision) {
    check(this.#canAdd() && this.size < limit)
    const slug = independent(source).identity
    for (const { record } of this.#rows.values()) {
      check(slug !== independent(record.revision.source).identity && revision?.repository !== record.revision.repository)
    }
  }

  cancel() { this.#pending = undefined }
  close() { this.cancel(); this.#closed = true }

  async prepare(source, options) {
    return this.#run(options, async () => {
      this.cancel()
      this.#available(source)
      const pending = this.#pending = { reader: this.reader }
      const next = await reviewStorefront(source, { reader: pending.reader, signal: options.signal })
      this.#live(options)
      check(this.#pending === pending && pending.reader === this.reader)
      this.#available(source, next.revision)
      pending.next = next
      pending.review = Object.freeze({ revision: next.revision, publisher: next.shop.publisher,
        description: next.shop.description, listings: next.shop.entries.length })
      return pending.review
    })
  }

  async approve(review, options) {
    const pending = this.#pending
    check(review && pending?.review === review && !pending.used && pending.reader === this.reader)
    pending.used = true
    try {
      return await this.#run(options, async () => {
        const { next } = pending, { revision } = next
        this.#available(revision.source, revision)
        await reviewStorefront(revision.source, { previous: next, reader: pending.reader,
          signal: options.signal, verify: true })
        this.#live(options)
        check(pending === this.#pending && pending.reader === this.reader)
        this.#available(revision.source, revision)
        this.#accept(undefined, next, options)
        return this.store(shopKey(revision))
      })
    } finally {
      if (this.#pending === pending) this.cancel()
    }
  }

  // One explicit preview may complete an identity in the current catalog.
  // It never advances the catalog check time, trust or install permissions.
  async #identify(row, shop, item, options) {
    const spec = lookupEntry(shop, item)
    check(spec)
    this.#files(row, shop)
    const reader = this.reader
    const result = await resolvePreview(spec, options)
    this.#live(options)
    check(reader === this.reader && this.#rows.get(shop.key) === row)
    this.#files(row, shop)
    const history = rememberListing(row.history, spec, result.preview.release)
    const publish = storage => {
      check(storage === this.#storage)
      if (isDeepStrictEqual(history, row.history)) {
        if (options.previews) storage.write()
        return
      }
      const { revision, checked } = row.record
      const cache = { digest: revision.contents, bytes: this.#cache.read(revision.contents) }
      this.#accept(row, { revision, history, sources: row.sources, cache }, { ...options, now: () => checked })
    }
    if (options.previews) options.previews.save(result.spec, result.preview, options, publish)
    else publish(this.#storage)
    const updated = row.store.shop
    const card = updated.items[result.preview.release.id]
    check(card?.entryID === item.entryID)
    return { shop: updated, item: card, preview: result.preview }
  }

  async #refresh(row, options, verifyShop) {
    check(row?.history)
    const { record, history, view } = row
    const { revision } = record
    const reader = this.reader
    if (verifyShop) check(view?.shop === verifyShop)
    this.#files(row, view?.shop)
    const next = await reviewStorefront(revision.source, { previous: { revision, history, sources: row.sources }, reader,
      packages: options.reader, permit: typeof options.reader === 'function' ? options.permit : undefined,
      signal: options.signal,
      verify: !!verifyShop, recover: !view })
    this.#live(options)
    check(reader === this.reader && this.#rows.get(shopKey(revision)) === row)
    this.#files(row, view?.shop)
    if (verifyShop) return
    this.#accept(row, next, options)
    return !!next
  }

  #accept(before, next, options) {
    const checked = (options.now ?? Date.now)()
    check(time(checked))
    const revision = next?.revision ?? before.record.revision
    const key = shopKey(revision)
    const store = before?.store ?? this.#handle(key)
    const view = next ? publicView(next, next.cache.bytes) : before.view
    const staged = []
    try {
      let digest = before?.record.history
      if (next) {
        const file = encodeHistory(revision, next.history, next.sources)
        digest = file.digest
        staged.push(this.#histories.stage(file))
        staged.push(this.#cache.stage(next.cache))
      }
      this.#live(options)
      const instance = before?.record.instance ?? randomBytes(32).toString('hex')
      const record = Object.freeze({ revision, history: digest, checked, instance })
      const row = { record, view, store, history: next?.history ?? before.history, sources: next?.sources ?? before?.sources }
      this.#save(key, before, row)
      staged.length = 0
    } finally {
      for (const file of staged) if (file.created) this.#retire(file.digest)
    }
  }

  remove(store) {
    this.#current()
    const before = this.#rows.get(store?.key)
    check(!this.working && before && before.store === store)
    this.#save(store.key, before)
  }

  #retire(digest) {
    for (const { record } of this.#rows.values()) {
      if (record.history === digest || record.revision.contents === digest) return
    }
    this.#cache.retire(digest)
  }

  #save(key, before, row) {
    this.#current()
    check(this.#rows.get(key) === before)
    const rows = new Map(this.#rows)
    if (row) rows.set(key, row)
    else rows.delete(key)
    const next = serialize(rows), storage = this.#storage
    const previous = before?.record.revision, revision = row?.record.revision
    let undo
    if (!previous || !revision) undo = resetPublic(storage, previous ?? revision)
    else if (previous.commit !== revision.commit) {
      undo = retireApprovals(storage, previous, revision, publicSlots(previous).access)
    }
    storage.values.publicShops = structuredClone(next)
    try { storage.write() } catch (error) {
      undo?.()
      if (this.#saved === undefined) delete storage.values.publicShops
      else storage.values.publicShops = structuredClone(this.#saved)
      throw error
    }
    this.#saved = next
    this.#rows = rows
    this.#publish()
    if (before) {
      this.#retire(before.record.history)
      this.#retire(previous.contents)
    }
  }
}

module.exports = { PublicShops }
