'use strict'
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { check } = require('../packages/xml.cjs')
const { directory, local } = require('../packages/files.cjs')
const { identity } = require('../packages/tree.cjs')
const { limit, registrations, serialize } = require('../packages/subscription.cjs')
const { loadProject } = require('./shop-project.cjs')
const { personalOffer, gallerySeed } = require('./shops.cjs')
const { PublicShops } = require('./public-shops.cjs')
const fold = name => name.normalize().toLowerCase()

// This object belongs to the host. The renderer receives only the public
// descriptors it publishes, never paths, registration XML or handles.
class LocalShops {
  #entries = new Map()
  #owned = new Set()
  #gallery = new Map()
  #unavailable = false
  #pending
  #book
  #closed = false

  constructor(home, storage, load = loadProject) {
    this.home = home
    this.storage = storage
    this.load = load
    this.included = home.shops.filter(s => s.channel !== 'example')
    this.examples = home.shops.filter(s => s.channel === 'example')
  }

  async open() {
    check(!this.#book && !this.#closed)
    try {
      this.#book = this.storage.shops()
      const { library } = this.#book
      for (const record of registrations(this.#book.current(), library)) {
        let data
        try {
          data = await this.load({ library, value: record.folder, previous: record, reopen: true })
        } catch { /* Keep the subscription available for repair or removal. */ }
        if (this.#closed) return
        this.#entries.set(record.key, { record, data })
      }
      this.#book.current()
    } catch {
      this.#entries.clear()
      this.#book = null
    }
    this.public = new PublicShops(this.storage, () => this.#publish(), () => this.canAdd)
    // An existing library may already have 24 subscriptions from a build
    // without the Gallery. Never displace a user's shop for a new default.
    if (this.storage.values.galleryMembership === undefined &&
        this.included.length + this.#entries.size + this.public.size > limit) {
      this.included = this.included.filter(shop => !gallerySeed(shop))
    }
    this.#publish()
  }

  get canAdd() { return !this.#closed && !this.#pending && this.home.localShops.canAdd }

  replaceGallery(previous, shop, media, unavailable = false) {
    check(!this.#closed && this.included.find(gallerySeed) === previous && (!shop || gallerySeed(shop)))
    if (previous) this.included.splice(this.included.indexOf(previous), 1)
    if (shop) this.included.unshift(shop)
    this.#unavailable = unavailable
    this.#gallery = media
    this.#publish()
  }

  #publish() {
    const stores = [], descriptors = [], remote = [], owned = new Set()
    const { home } = this
    const retain = media => {
      for (const [key, bytes] of media) {
        if (!home.media.has(key)) home.media.set(key, bytes)
        else if (!this.#owned.has(key) && !owned.has(key)) continue
        // Reuse identical media across personal shops.
        owned.add(key)
        media.set(key, home.media.get(key))
      }
    }
    retain(this.#gallery)
    for (const { record, data } of this.#entries.values()) {
      const { key, name, id, version } = record
      descriptors.push({ key, name, id, version, available: !!data, saved: !!data?.shop.saved })
      if (!data) continue
      stores.push(data.shop)
      retain(data.media)
    }
    for (const { descriptor, view } of this.public.displays()) {
      remote.push(descriptor)
      if (!view) continue
      stores.push(view.shop)
      retain(view.media)
    }
    for (const key of this.#owned) if (!owned.has(key)) home.media.delete(key)
    this.#owned = owned
    const count = this.included.length + this.#entries.size + this.public.size + Number(this.#unavailable)
    const canAdd = !!this.#book && !this.public.blocked && count < limit
    home.localShops = { descriptors, blocked: !this.#book, count, limit, canAdd }
    home.publicShops = { descriptors: remote, blocked: this.public.blocked, canAdd }
    home.shops = [...this.included, ...stores, ...this.examples]
  }

  cancel() {
    this.#pending?.controller.abort()
    this.#pending = undefined
  }

  close() {
    this.cancel()
    this.public?.close()
    this.#closed = true
  }

  async check(shop, signal, item) {
    const entry = this.#entries.get(shop?.key)
    check(!this.#closed && entry && entry.data?.shop === shop && shop.channel === 'local')
    if (item) check(personalOffer(shop, item)?.reason === '')
    const { record } = entry
    this.#book.current()
    const fresh = await this.load({ library: this.#book.library, value: record.folder,
      previous: record, observe: !!item }, signal)
    const current = () => {
      check(!this.#closed && !signal?.aborted && this.#entries.get(shop.key) === entry &&
        entry.data.fingerprint === fresh.fingerprint && isDeepStrictEqual(record, fresh.record))
      this.#book.current()
    }
    current()
    if (!item) return

    // Only the original host-owned listing can grant a package path. At
    // publication recheck the files used to validate the live catalog,
    // even the presentation files outside the package itself.
    const folder = path.join(record.folder, ...item.folder.split('/'))
    const origin = directory(folder)
    const verify = () => {
      current()
      check(personalOffer(shop, item)?.reason === '' && isDeepStrictEqual(shop, fresh.shop))
      directory(folder, origin)
      check(fresh.records?.size)
      for (const [file, stamp] of fresh.records) check(identity(local(file)) === stamp)
      return true
    }
    verify()
    return Object.freeze({ folder, verify })
  }

  async prepare(kind, value) {
    this.cancel()
    check(!this.#closed && this.#book && ['add', 'refresh', 'remove'].includes(kind))
    this.#book.current()
    const previous = kind === 'add' ? undefined : this.#entries.get(value)?.record
    check(kind === 'add' ? this.home.localShops.canAdd : !!previous)
    const pending = this.#pending = { controller: new AbortController(), kind, previous }
    try {
      if (kind !== 'remove') {
        const data = await this.load({ library: this.#book.library, value: previous?.folder ?? value, previous },
          pending.controller.signal)
        check(this.#pending === pending)
        if (!previous) {
          check(![...this.#entries.values()].some(row => fold(row.record.folder) === fold(data.record.folder)),
            'Shop already registered')
        }
        pending.data = data
      }
      const record = pending.data?.record ?? previous
      const { id, name, key, folder, policy, version } = record
      const shop = pending.data?.shop
      const duplicate = this.home.shops.some(item => item.id === id && item.key !== key) ||
        this.home.localShops.descriptors.some(item => item.id === id && item.key !== key)
      pending.review = Object.freeze({ kind, key, folder, id, name, policy, version, duplicate,
        publisher: shop?.publisher, listings: shop && Object.keys(shop.items).length })
      return pending.review
    } catch (error) {
      if (this.#pending === pending) this.cancel()
      throw error
    }
  }

  // Single-use review. A fresh worker checks all files before the registry
  // changes. Only after durable publication may the displayed catalog change.
  async approve(review, valid) {
    const request = this.#pending
    check(request && review && request.review === review && !request.used)
    request.used = true
    try {
      check(valid())
      const { kind, data, previous } = request
      const next = new Map(this.#entries)
      if (kind === 'remove') next.delete(previous.key)
      else {
        const fresh = await this.load({ library: this.#book.library, value: data.record.folder, previous },
          request.controller.signal)
        check(data.fingerprint === fresh.fingerprint && isDeepStrictEqual(data.record, fresh.record))
        next.set(fresh.record.key, { record: fresh.record, data: fresh })
      }
      check(this.#pending === request && valid())
      if (kind === 'add') check(this.home.localShops.canAdd)
      this.#book.write(serialize([...next.values()].map(row => row.record)))
      this.#entries = next
      this.#publish()
    } finally {
      if (this.#pending === request) this.cancel()
    }
  }
}

module.exports = { LocalShops }
