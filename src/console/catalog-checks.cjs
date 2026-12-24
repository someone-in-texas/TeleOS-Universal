'use strict'
const { CatalogSchedule, sourceReview } = require('../updates/catalog-schedule.cjs')
const { galleryEntry } = require('../runtime/shops.cjs')
const { PreviewShelf } = require('./preview-shelf.cjs')

class CatalogChecks {
  #pending
  #sequence = 0
  #job
  #timer
  #lastShop
  #review
  #closed = false

  constructor(host, store, reader, now = Date.now) {
    this.host = host
    this.store = store
    this.reader = reader
    this.now = now
    this.schedule = new CatalogSchedule(host.storage)
    this.previews = new PreviewShelf(host.menu.home, host.storage)
    this.message = ''
  }

  get review() {
    if (this.#lastShop !== this.store.shop) {
      this.#lastShop = this.store.shop
      this.#review = sourceReview(this.store.shop)
    }
    return this.#review
  }

  get busy() { return !!this.#job }
  get blocked() { return this.store.blocked || this.schedule.damaged }
  get status() {
    if (this.blocked) return 'Check saved files'
    if (!this.schedule.enabled) return 'Off'
    return this.schedule.matches(this.review) ? 'On' : 'Sources changed'
  }

  allowed(layer) {
    const { menu, profiles, updates, ending, sheetOpen } = this.host
    return !this.#closed && !ending && !sheetOpen && !this.blocked && typeof this.reader === 'function' &&
      !menu.software.busy && updates.allowed() && menu.layer === layer && !menu.home.localShops?.blocked &&
      (!layer || profiles.available(layer))
  }

  sync() {
    const { menu } = this.host
    const layer = menu.layer
    if (this.#pending) {
      if (this.#pending.layer !== layer) this.#pending = null
      else if (!this.allowed(layer) || this.#pending.review !== this.review) {
        this.#pending = null
        menu.back()
      }
    }
    if (this.busy && !this.allowed(this.#job.layer)) this.stop()
    if (['catalogChecks', 'listing'].includes(layer?.key) && !menu.items.some(row => row.key === layer.focus)) {
      layer.focus = menu.items[0]?.key
    }
    if (this.busy || layer || !this.allowed(undefined)) return this.#unschedule()
    if (!this.#timer) this.#schedule()
  }

  #unschedule() {
    clearTimeout(this.#timer)
    this.#timer = null
  }

  #schedule() {
    const delay = this.schedule.delay(this.review, this.store.checked, this.now())
    if (delay === undefined) return
    this.#timer = setTimeout(() => {
      this.#timer = null
      if (!this.allowed(undefined) || this.busy) return
      if (this.schedule.delay(this.review, this.store.checked, this.now()) === 0) {
        this.#start(this.review, true, undefined)
      } else this.#schedule()
    }, Math.max(1500, delay))
    this.#timer.unref?.()
  }

  action(key) {
    const { menu } = this.host
    const layer = menu.layer
    if (!layer || layer.focus !== key || !menu.items.some(item => item.key === key)) return
    if (key === 'catalogStop') return this.stop()
    if (layer.key === 'catalogChecks' && key === 'catalogDaily' && this.schedule.enabled) {
      this.stop()
      try {
        this.schedule.save(null, this.now())
        this.message = 'Automatic Gallery checks are off.'
      } catch { this.message = 'Couldn’t save that choice.' }
      return
    }
    if (!this.allowed(layer) || this.busy) return
    if (layer.key === 'catalogReview') {
      const request = this.#pending
      if (layer !== request?.layer || layer.action !== key || request.review !== this.review) return
      this.#pending = null
      menu.back()
      this.#start(request.review, request.daily, menu.layer, request.item)
      return
    }
    if (layer.key === 'listing' && key === 'catalogPreview') {
      const { current, selected: item } = menu.shops
      const spec = galleryEntry(current, item)
      if (!spec || current !== this.store.shop || !this.review.permit(spec) || this.previews.blocked) return
      menu.show('catalogReview', { preview: true, sources: [{ title: item.label, source: item.repository +
        (item.subdirectory ? '  ·  ' + item.subdirectory : '') }], action: 'catalogAllow-' + ++this.#sequence })
      this.#pending = { layer: menu.layer, review: this.review, item }
      return
    }
    if (layer.key !== 'catalogChecks' || !['catalogOnce', 'catalogDaily'].includes(key)) return
    const review = this.review, daily = key === 'catalogDaily'
    menu.show('catalogReview', { daily, sources: review.sources, action: 'catalogAllow-' + ++this.#sequence })
    this.#pending = { layer: menu.layer, review, daily }
  }

  #start(review, daily, layer, item) {
    if (!this.allowed(layer) || this.busy || this.store.working || this.previews.working || this.review !== review) return
    const { shops } = this.host.menu
    const old = this.store.shop
    if (item && (layer?.key !== 'listing' || shops.current !== old || shops.selected !== item)) return
    if (daily) {
      try { this.schedule.save(review, this.now()) } catch {
        this.message = 'Couldn’t save the Gallery schedule.'
        return
      }
    }
    const controller = new AbortController()
    const job = this.#job = { controller, layer, item }
    if (layer) layer.focus = 'catalogStop'
    const active = () => this.#job === job && this.allowed(layer) &&
      (!item || (this.store.shop === old && shops.current === old && shops.selected === item))
    const timeout = AbortSignal.timeout(120000)
    const signal = AbortSignal.any([controller.signal, timeout])
    const options = { signal, active, reader: this.reader, permit: review.permit, now: this.now }
    const result = item ? this.#detail(old, item, layer, options) : this.#catalog(old, !layer, options)
    this.finished = result.finally(() => {
      if (this.#job === job) this.#job = null
      if (!this.#closed) this.host.present()
    })
    this.host.present()
  }

  async #detail(shop, item, layer, options) {
    layer.previewMessage = 'Checking this listing…'
    try {
      const card = await this.previews.refresh(shop, item, { ...options, details: true })
      if (!options.active() || !card) return
      layer.photo = 0
      layer.focus = card.screenshots.length ? 'shopPreview' : 'shopAbout'
      layer.previewMessage = 'Listing checked'
    } catch {
      if (options.active()) layer.previewMessage = 'Couldn’t verify this preview.'
    }
  }

  async #catalog(old, automatic, options) {
    this.message = 'Checking the Gallery…'
    let changed
    try { changed = await this.store.refresh(options) } catch {
      if (options.active()) this.message = 'Couldn’t verify the Gallery. Your catalog is unchanged.'
      return
    }
    if (changed) {
      this.host.menu.shops.positions.delete(old)
      this.previews.clear()
    }
    if (!options.active()) return
    this.message = changed ? 'The Gallery has been updated.' : 'The Gallery is up to date.'
    if (automatic && this.schedule.matches(this.review)) {
      await this.previews.warm(this.store.shop, options)
    }
  }

  stop() {
    const job = this.#job
    this.#job = null
    if (job) {
      job.controller.abort()
      if (job.item) job.layer.previewMessage = 'Check stopped.'
      else this.message = 'Check stopped.'
    }
  }

  close() {
    this.#closed = true
    this.#pending = null
    this.#unschedule()
    this.stop()
  }
}

module.exports = { CatalogChecks }
