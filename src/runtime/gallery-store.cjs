'use strict'
const { isDeepStrictEqual } = require('node:util')
const { createHash } = require('node:crypto')
const { seed, edition, verifyEvidence, reconcile, remember } = require('../packages/gallery.cjs')
const { accepting } = require('../updates/source-history.cjs')
const { readShop } = require('../packages/shop.cjs')
const { reviewGallery, confirmGallery, refreshGallery, encodeGallery, decodeGallery, maximum,
  previousGallery, recoverGallery, earlierReader, restoreEarlierReader } = require('../updates/gallery.cjs')
const { membership, manual, changeMembership } = require('./gallery-membership.cjs')
const { contentCache } = require('./catalog-cache.cjs')
const { retireApprovals } = require('./shop-permissions.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the saved Game Gallery files and try again')
}

// Keep the player's evidence in the marked settings. A lost image cache
// can then be rebuilt without resetting the listing or reviving a grant.
function retained({ revision, history, sources }) {
  verifyEvidence(revision, history, sources)
  const bytes = Buffer.from(JSON.stringify([revision, history, sources]))
  check(bytes.length <= 2 * 1024 ** 2)
  return { history, ...(sources && { sources }), digest: createHash('sha256').update(bytes).digest('hex') }
}

function evidence(saved) {
  if (saved.evidence === undefined) {
    check(saved.revision.moves === undefined)
    return
  }
  const { history, sources } = saved.evidence
  const record = { revision: saved.revision, history, sources }
  check(isDeepStrictEqual(saved.evidence, retained(record)))
  return record
}

class GalleryStore {
  #storage
  #cache
  #display
  #current
  #saved
  #working = false
  #blocked = false
  #legacy = false
  #missing = false
  #repair
  #canAdd
  #member
  #pending
  #unavailable = false

  constructor(storage, included, display, canAdd = () => false) {
    this.#storage = storage
    this.#cache = contentCache(() => storage.galleryFolder(), maximum)
    this.#current = included
    this.#display = display
    this.#canAdd = canAdd
    const saved = this.#saved = structuredClone(storage.values.galleryCatalog)
    this.#member = structuredClone(storage.values.galleryMembership)
    try {
      const { removed, instance } = membership(this.#member)
      if (removed) {
        check(!saved)
        if (included) display(included.shop).publish()
        this.#current = undefined
        return
      }
      if (!instance && !included) return
      if (!instance && saved === undefined) return
      check(saved?.format === 1 && Number.isSafeInteger(saved.checked) && saved.checked >= 0)
      check(saved.instance === instance)
      const kind = earlierReader(saved.revision) ? 'earlier' : edition(saved.revision)
      const data = evidence(saved)
      const missing = this.#missing = saved.cache !== undefined && this.#cache.missing(saved.cache)
      let next
      if (kind === 'earlier') {
        next = restoreEarlierReader(saved, missing ? undefined : this.#cache.read(saved.cache), included.files)
      } else if (saved.cache !== undefined && !missing) {
        const bytes = this.#cache.read(saved.cache)
        next = decodeGallery(bytes, saved.cache, saved.revision, data)
      } else if (kind === 'previous') {
        next = previousGallery(saved.revision, included.files, data?.history, data?.sources)
      } else if (kind === 'included') {
        check(data && included?.files && isDeepStrictEqual(saved.revision, included.revision))
        const state = reconcile(readShop(included.files), data.history, true, data.sources)
        next = { ...data, ...state, files: included.files }
      } else {
        check(missing && data)
        this.#repair = data
        this.#blocked = this.#unavailable = true
        this.#current = undefined
        display(included?.shop, undefined, undefined, true).publish()
        return
      }
      this.#legacy = kind === 'previous' || kind === 'earlier'
      this.#adopt(next, display(included?.shop, next, instance))
    } catch {
      this.#blocked = true
      display(included?.shop, undefined, undefined, true).publish()
      this.#unavailable = true
      this.#current = undefined
    }
  }

  get shop() { return this.#current?.shop }
  get revision() { return this.#current?.revision ?? this.#repair?.revision }
  get repairable() { return !!this.#repair }
  get instance() { return this.#member?.instance }
  get registered() { return !!this.shop || this.#unavailable }
  get checked() { return this.#blocked || this.#legacy ? 0 : this.#saved?.checked ?? 0 }
  get blocked() { return this.#blocked }
  get working() { return this.#working }

  #adopt({ revision, history, files, sources, omitTheme }, view) {
    view.publish()
    this.#current = { revision, history, shop: view.shop, files, sources, omitTheme }
  }

  #settings() {
    this.#storage.checkCurrent()
    check(isDeepStrictEqual(this.#storage.values.galleryCatalog, this.#saved) &&
      isDeepStrictEqual(this.#storage.values.galleryMembership, this.#member))
  }

  #verify() {
    this.#settings()
    check(this.shop || this.#repair)
    const key = this.#saved?.cache
    if (this.#missing) check(this.#cache.missing(key))
    else if (key) check(createHash('sha256').update(this.#cache.read(key)).digest('hex') === key)
  }

  cancel() { this.#pending = undefined }

  #available(options) {
    options.signal?.throwIfAborted()
    this.#settings()
    check(!this.registered && !this.#blocked && this.#canAdd() && options.active() &&
      typeof options.reader === 'function')
  }

  async prepare(source, options) {
    check(!this.working && source === seed.source)
    this.#available(options)
    const pending = this.#pending = { reader: options.reader }
    this.#working = true
    try {
      const next = await reviewGallery(options)
      this.#available(options)
      check(this.#pending === pending)
      pending.next = next
      pending.review = Object.freeze({ revision: Object.freeze({ ...next.revision, name: next.shop.name,
        commit: next.tip }), publisher: next.shop.publisher, listings: next.shop.entries.length })
      return pending.review
    } finally { this.#working = false }
  }

  async approve(review, options) {
    const pending = this.#pending
    check(!this.working && review && review === pending?.review && !pending.used && pending.reader === options.reader)
    this.#working = pending.used = true
    let staged
    try {
      this.#available(options)
      const { next } = pending
      await confirmGallery(next.tip, options)
      this.#available(options)
      check(pending === this.#pending)
      const state = manual()
      const view = this.#display(undefined, next, state.instance)
      const checked = (options.now ?? Date.now)()
      check(Number.isSafeInteger(checked) && checked >= 0)
      staged = this.#cache.stage(encodeGallery(next))
      this.#available(options)
      check(pending === this.#pending)
      const record = { format: 1, revision: next.revision, checked, cache: staged.digest,
        instance: state.instance, evidence: retained(next) }
      changeMembership(this.#storage, state, record)
      staged = undefined
      this.#saved = structuredClone(record)
      this.#member = state
      this.#legacy = false
      this.#adopt(next, view)
      return this.shop
    } finally {
      if (staged?.created) this.#cache.retire(staged.digest)
      if (pending === this.#pending) this.cancel()
      this.#working = false
    }
  }

  remove(shop) {
    check(!this.working && this.registered && shop === this.shop)
    this.#settings()
    const view = this.#display(shop)
    const state = Object.freeze({ format: 1, removed: true })
    changeMembership(this.#storage, state)
    const old = this.#saved?.cache
    this.#saved = this.#current = undefined
    this.#member = state
    this.#unavailable = this.#legacy = this.#blocked = this.#missing = false
    this.#repair = undefined
    view.publish()
    this.#cache.retire(old)
  }

  check(shop) {
    check(shop && !this.#blocked && this.shop === shop)
    this.#verify()
  }

  // Approval and activation recheck the active catalog without moving
  // its pointer, fetching changed pins or resetting the daily schedule.
  async verify(shop, { reader, signal, active }) {
    check(!this.#blocked && !this.#working && this.shop === shop && typeof reader === 'function' && active())
    this.#working = true
    try {
      this.#verify()
      check(!await refreshGallery(this.#current, { reader, signal, verify: true }))
      this.#verify()
      check(active() && this.shop === shop && !signal.aborted)
    } finally { this.#working = false }
  }

  acceptSource(shop, item, decision, options) {
    check(!this.#working && !options.signal.aborted && options.active())
    this.check(shop)
    const { change, spec, release } = require('./source-review.cjs').claimListing(shop, item, decision)
    const current = this.#current
    const sources = accepting(current.sources, change)
    const history = remember(current.history, spec, release)
    const next = { ...current, sources, history }
    const record = { ...this.#saved, evidence: retained(next) }
    const view = this.#display(shop, next, this.instance)
    const storage = this.#storage
    this.check(shop)
    check(!options.signal.aborted && options.active())
    storage.values.galleryCatalog = record
    try { storage.write() } catch (error) {
      storage.values.galleryCatalog = structuredClone(this.#saved)
      throw error
    }
    this.#saved = structuredClone(record)
    this.#adopt(next, view)
    return this.shop
  }

  async refresh({ reader, permit, signal, active, now = Date.now }) {
    check((!this.#blocked || this.repairable) && !this.#working && typeof reader === 'function' && active())
    this.#working = true
    let pending
    try {
      this.#verify()
      const next = this.#repair ? await recoverGallery(this.#repair, { reader, signal })
        : await refreshGallery(this.#current, { reader, permit, signal })
      check(active() && !signal.aborted)
      const storage = this.#storage
      const view = next && this.#display(this.shop, next, this.instance)
      const old = this.#saved?.cache
      this.#verify()
      if (next) pending = this.#cache.stage(encodeGallery(next))
      const replaced = old && earlierReader(this.#saved.revision)
      const cache = pending?.digest ?? (this.#missing || replaced ? undefined : old)
      if (this.#missing && pending?.digest === old) this.#settings()
      else this.#verify()
      const checked = now()
      check(Number.isSafeInteger(checked) && checked >= 0 && active() && !signal.aborted)
      const record = { format: 1, revision: (next ?? this.#current).revision, checked, ...(cache && { cache }),
        evidence: retained(next ?? this.#current), ...(this.instance && { instance: this.instance }) }
      const undo = next && !this.#repair && retireApprovals(storage, this.#current.revision, next.revision)
      storage.values.galleryCatalog = record
      try { storage.write() } catch (error) {
        undo?.()
        if (this.#saved === undefined) delete storage.values.galleryCatalog
        else storage.values.galleryCatalog = structuredClone(this.#saved)
        throw error
      }
      this.#saved = structuredClone(record)
      this.#repair = undefined
      this.#missing = this.#blocked = this.#unavailable = this.#legacy = false
      pending = null
      if (next) this.#adopt(next, view)
      if (cache !== old) this.#cache.retire(old)
      return !!next
    } finally {
      if (pending?.created) this.#cache.retire(pending.digest)
      this.#working = false
    }
  }
}

module.exports = { GalleryStore }
