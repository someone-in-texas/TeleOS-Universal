'use strict'
const { isDeepStrictEqual } = require('node:util')
const { createHash } = require('node:crypto')
const { edition } = require('../packages/gallery.cjs')
const { refreshGallery, encodeGallery, decodeGallery, maximum } = require('../updates/gallery.cjs')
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

  constructor(storage, included, display) {
    this.#storage = storage
    this.#cache = contentCache(() => storage.galleryFolder(), maximum)
    this.#current = included
    this.#display = display
    const saved = this.#saved = structuredClone(storage.values.galleryCatalog)
    if (saved === undefined) return
    try {
      check(saved?.format === 1 && Number.isSafeInteger(saved.checked) && saved.checked >= 0)
      const kind = edition(saved.revision)
      if (kind === 'newer') {
        const bytes = this.#cache.read(saved.cache)
        const next = decodeGallery(bytes, saved.cache, saved.revision)
        this.#adopt(next, display(included.shop, next))
      } else {
        check(saved.cache === undefined)
        this.#legacy = kind === 'previous'
      }
    } catch {
      this.#blocked = true
    }
  }

  get shop() { return this.#current.shop }
  get checked() { return this.#blocked || this.#legacy ? 0 : this.#saved?.checked ?? 0 }
  get blocked() { return this.#blocked }
  get working() { return this.#working }

  #adopt({ revision, history }, view) {
    view.publish()
    this.#current = { revision, history, shop: view.shop }
  }

  #verify() {
    this.#storage.checkCurrent()
    check(isDeepStrictEqual(this.#storage.values.galleryCatalog, this.#saved))
    const key = this.#saved?.cache
    if (key) check(createHash('sha256').update(this.#cache.read(key)).digest('hex') === key)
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
      const view = next && this.#display(this.shop, next)
      const old = this.#saved?.cache
      if (next) pending = this.#cache.stage(encodeGallery(next))
      const cache = pending?.digest ?? old
      this.#verify()
      const checked = now()
      check(Number.isSafeInteger(checked) && checked >= 0 && active() && !signal.aborted)
      const record = { format: 1, revision: (next ?? this.#current).revision, checked, ...(cache && { cache }) }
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
