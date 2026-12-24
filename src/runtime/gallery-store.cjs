'use strict'
const { isDeepStrictEqual } = require('node:util')
const { createHash } = require('node:crypto')
const { seed, edition } = require('../packages/gallery.cjs')
const { reviewGallery, confirmGallery, refreshGallery, encodeGallery, decodeGallery, maximum } = require('../updates/gallery.cjs')
const { membership, manual, changeMembership } = require('./gallery-membership.cjs')
const { contentCache } = require('./catalog-cache.cjs')
const { retireApprovals } = require('./shop-permissions.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the saved Game Gallery files and try again')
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
      const kind = edition(saved.revision)
      if (instance || kind === 'newer') {
        const bytes = this.#cache.read(saved.cache)
        const next = decodeGallery(bytes, saved.cache, saved.revision)
        this.#adopt(next, display(included?.shop, next, instance))
      } else {
        check(saved.cache === undefined)
        this.#legacy = kind === 'previous'
      }
    } catch {
      this.#blocked = true
      if (this.#member !== undefined || saved?.instance !== undefined) {
        display(included?.shop, undefined, undefined, true).publish()
        this.#unavailable = true
        this.#current = undefined
      }
    }
  }

  get shop() { return this.#current?.shop }
  get revision() { return this.#current?.revision }
  get instance() { return this.#member?.instance }
  get registered() { return !!this.shop || this.#unavailable }
  get checked() { return this.#blocked || this.#legacy ? 0 : this.#saved?.checked ?? 0 }
  get blocked() { return this.#blocked }
  get working() { return this.#working }

  #adopt({ revision, history }, view) {
    view.publish()
    this.#current = { revision, history, shop: view.shop }
  }

  #settings() {
    this.#storage.checkCurrent()
    check(isDeepStrictEqual(this.#storage.values.galleryCatalog, this.#saved) &&
      isDeepStrictEqual(this.#storage.values.galleryMembership, this.#member))
  }

  #verify() {
    this.#settings()
    check(this.shop)
    const key = this.#saved?.cache
    if (key) check(createHash('sha256').update(this.#cache.read(key)).digest('hex') === key)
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
      const record = { format: 1, revision: next.revision, checked, cache: staged.digest, instance: state.instance }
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
    this.#unavailable = this.#legacy = this.#blocked = false
    view.publish()
    this.#cache.retire(old)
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

  async refresh({ reader, permit, signal, active, now = Date.now }) {
    check(!this.#blocked && !this.#working && typeof reader === 'function' && active())
    this.#working = true
    let pending
    try {
      this.#verify()
      const next = await refreshGallery(this.#current, { reader, permit, signal })
      check(active() && !signal.aborted)
      const storage = this.#storage
      const view = next && this.#display(this.shop, next, this.instance)
      const old = this.#saved?.cache
      if (next) pending = this.#cache.stage(encodeGallery(next))
      const cache = pending?.digest ?? old
      this.#verify()
      const checked = now()
      check(Number.isSafeInteger(checked) && checked >= 0 && active() && !signal.aborted)
      const record = { format: 1, revision: (next ?? this.#current).revision, checked, ...(cache && { cache }),
        ...(this.instance && { instance: this.instance }) }
      const undo = next && retireApprovals(storage, this.#current.revision, next.revision)
      storage.values.galleryCatalog = record
      try { storage.write() } catch (error) {
        undo?.()
        if (this.#saved === undefined) delete storage.values.galleryCatalog
        else storage.values.galleryCatalog = structuredClone(this.#saved)
        throw error
      }
      this.#saved = structuredClone(record)
      this.#legacy = false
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
