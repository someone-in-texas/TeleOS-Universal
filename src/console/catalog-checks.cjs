'use strict'
const { GitHubRateLimit } = require('../updates/github.cjs')
const { CatalogSchedule, sourceReview } = require('../updates/catalog-schedule.cjs')
const { shopEntry, lookupEntry } = require('../runtime/shops.cjs')
const { publicSlots } = require('../runtime/shop-permissions.cjs')
const { PreviewShelf } = require('./preview-shelf.cjs')
const { SourceMoveError } = require('../packages/source-moves.cjs')

const day = 86400000

// One coordinator owns the per-library preview cache, reviews and Home
// timer. Each subscription gets a separate source scope and last attempt.
class CatalogChecks {
  #pending
  #sequence = 0
  #job
  #timer
  #nextPass = 0
  #states = new WeakMap()
  #closed = false

  constructor(host, store, reader, now = Date.now, subscriptions) {
    this.host = host
    this.gallery = store
    this.subscriptions = subscriptions
    this.reader = reader
    this.now = now
    this.previews = new PreviewShelf(host.menu.home, host.storage)
  }

  get included() { if (this.gallery?.shop || this.gallery?.repairable) return this.gallery }

  forShop(shop) {
    if (!shop) return
    const store = shop.channel === 'public' ? this.subscriptions?.store(shop.key) : this.included
    if (store?.shop === shop) return store
  }

  // Keep refresh failures local to this subscription and session. A failed
  // listing preview, a canceled check or a previous membership doesn't count.
  freshness(shop) {
    const store = this.forShop(shop)
    if (!store) return
    const state = this.#states.get(store)
    if (store.blocked || (state?.failed && state.instance === store.instance && state.shop === shop)) {
      return { stale: true }
    }
    const { checked } = store
    if (Number.isSafeInteger(checked) && checked > 0 && checked <= 8640000000000000) return { checked }
  }

  get store() {
    const { menu } = this.host
    const panel = menu.layers.findLast(layer => ['listing', 'browseShop', 'shops'].includes(layer.key))
    if (panel?.key === 'listing' || panel?.key === 'browseShop') return this.forShop(menu.shops.current)
    if (panel?.key === 'shops') {
      if (panel.kind === 'public') return this.subscriptions?.store(panel.source)
      if (panel.kind !== 'gallery' || this.included?.shop?.key !== panel.source) return
    }
    return this.included
  }

  #state(store) {
    if (!store) return
    let state = this.#states.get(store)
    if (!state || state.instance !== store.instance) {
      const slot = store === this.included ? undefined : publicSlots(store.revision).checks
      state = { store, instance: store.instance, schedule: new CatalogSchedule(this.host.storage, slot), message: '' }
      this.#states.set(store, state)
    }
    if (!state.review || state.shop !== store.shop) {
      state.shop = store.shop
      state.failed = false
      state.review = sourceReview(store.shop, store.revision)
    }
    return state
  }

  get review() { return this.#state(this.store)?.review }
  get schedule() { return this.#state(this.store)?.schedule }
  get message() { return this.#state(this.store)?.message ?? '' }
  get busy() { return !!this.#job }
  unavailable(store) {
    return !store || store.blocked || this.#state(store).schedule.damaged
  }
  get blocked() { return this.unavailable(this.store) }
  get status() {
    if (this.blocked) return 'Check saved files'
    if (!this.schedule.enabled) return 'Off'
    return this.schedule.matches(this.review) ? 'On' : 'Sources changed'
  }

  // Only a live, already trusted shop may offer a one-time controller
  // check. This cannot grant trust, change the schedule or install code.
  padCheck(item) {
    const { menu } = this.host
    if (!menu.boot || !menu.pad || menu.changing || menu.suspended || !menu.packages) return false
    const shop = this.store?.shop
    if (!shop || this.blocked || !menu.home.shops.includes(shop) || !menu.shops.trust.trusted(shop)) return false
    if (!item) return true
    const spec = shopEntry(shop, item)
    return item.kind === 'game' && !item.access && menu.shops.current === shop &&
      menu.shops.selected === item && !!((spec && this.review.permit(spec)) || lookupEntry(shop, item))
  }

  #padReview(player, layer, store, key) {
    const { menu, controllers: { hub } } = this.host
    if (this.busy || store.working || !this.padCheck() || this.previews.working) return
    const { shop } = store
    const { review } = this
    const item = layer.key === 'listing' && key === 'catalogPreview' ? menu.shops.selected : undefined
    if (!item && !(layer.key === 'catalogChecks' && key === 'catalogOnce')) return
    if (item && (!this.padCheck(item) || this.previews.blocked)) return
    const full = menu.full, reader = this.reader, repositories = menu.repositories?.reader
    const session = () => menu.boot && menu.pad && !menu.changing && !menu.suspended &&
      menu.full === full && hub.usingPad && hub.active && hub.players[player.index]?.token === player.token &&
      reader === this.reader && (!item || repositories === menu.repositories?.reader) &&
      this.store === store && !!store.shop && menu.shops.trust.trusted(store.shop)
    const current = () => session() && menu.layers.includes(layer) && store.shop === shop &&
      this.review === review && this.padCheck(item) && layer.focus === key && !store.working &&
      !this.busy && (!item || (!this.previews.blocked && !this.previews.working))
    const sources = item ? [item.repository, item.subdirectory, item.commit || 'Default branch or published release'] :
      review.sources.map(entry => entry.source)
    menu.packages.reviewCheck(player, { type: item ? 'preview' : 'shop', sources,
      name: item ? shop.name + '  ·  ' + item.label : shop.name, current,
      start: () => {
        if (current() && this.#allowed(layer, store, session)) {
          this.#start([{ store, review, item }], layer, session)
        }
      } })
  }

  #available(layer, session) {
    const { menu, profiles, updates, ending, sheetOpen } = this.host
    return !this.#closed && !ending && !sheetOpen && typeof this.reader === 'function' &&
      !menu.software.busy && !menu.packages?.busy && !menu.repositories?.busy && updates.allowed() &&
      menu.layer === layer && !menu.home.localShops?.blocked &&
      (session ? session() : !layer || profiles.available(layer))
  }

  #allowed(layer, store, session) {
    if (!store || !this.#available(layer, session) || (layer && this.store !== store)) return false
    if (store !== this.included && (this.subscriptions?.store(store.key) !== store ||
        typeof this.subscriptions.reader !== 'function')) return false
    if (store.blocked && !(layer && store.repairable)) return false
    return !this.#state(store).schedule.damaged
  }

  sync() {
    const { menu } = this.host
    const layer = menu.layer
    if (this.#pending) {
      const { store, review } = this.#pending
      if (this.#pending.layer !== layer) this.#pending = null
      else if (!this.#allowed(layer, store) || review !== this.review) {
        this.#pending = null
        menu.back()
      }
    }
    if (this.busy && !this.#allowed(this.#job.layer, this.#job.store, this.#job.session)) this.stop()
    if (['catalogChecks', 'listing'].includes(layer?.key) && !menu.items.some(row => row.key === layer.focus)) {
      layer.focus = menu.items[0]?.key
    }
    if (layer) this.#nextPass = 0
    if (this.busy || layer || !this.#available(undefined)) return this.#unschedule()
    if (!this.#timer) this.#schedule()
  }

  #unschedule() {
    clearTimeout(this.#timer)
    this.#timer = null
  }

  #queue() {
    const stores = [this.included]
    for (const { descriptor } of this.subscriptions?.displays() ?? []) {
      if (descriptor.available) stores.push(this.subscriptions.store(descriptor.key))
    }
    const now = this.now()
    const queue = []
    for (const store of stores) {
      if (!this.#allowed(undefined, store)) continue
      const { review, schedule } = this.#state(store)
      if (schedule.afterUpgrade && this.host.menu.suspended) continue
      const delay = schedule.delay(review, store.checked, now)
      if (delay !== undefined) queue.push({ store, review, delay, daily: true, early: schedule.afterUpgrade })
    }
    return queue.sort((a, b) => a.delay - b.delay || Number(b.early) - Number(a.early) || a.store.checked - b.store.checked)
  }

  #schedule() {
    const next = this.#queue()[0]
    if (!next) return
    const delay = Math.max(1500, next.delay, Math.min(day, this.#nextPass - this.now()))
    this.#timer = setTimeout(() => {
      this.#timer = null
      if (!this.#available(undefined) || this.busy) return
      const due = this.#queue().filter(item => item.delay === 0)
      if (!due.length) return this.#schedule()
      // Repeated presentations of the same idle Home cannot start
      // another batch. A later Home visit can pick up remaining shops.
      if (due.length >= 2) this.#nextPass = this.now() + day
      this.#start(due.slice(0, 2), undefined)
    }, delay)
    this.#timer.unref?.()
  }

  action(key, player) {
    const { menu } = this.host
    const layer = menu.layer
    if (!layer || layer.focus !== key || !menu.items.some(item => item.key === key)) return
    if (key === 'catalogStop') return this.stop()
    const store = this.store, state = this.#state(store)
    if (!state) return
    const { review, schedule } = state
    if (player && menu.boot) return this.#padReview(player, layer, store, key)
    if (layer.key === 'catalogChecks' && key === 'catalogDaily' && schedule.enabled) {
      this.stop()
      try {
        schedule.save(null, this.now())
        state.message = 'Automatic catalog checks are off.'
      } catch { state.message = 'Couldn’t save that choice.' }
      return
    }
    if (!this.#allowed(layer, store) || this.busy) return
    if (layer.key === 'catalogReview') {
      const request = this.#pending
      if (layer !== request?.layer || layer.action !== key || request.review !== review || request.store !== store) return
      this.#pending = null
      menu.back()
      this.#start([request], menu.layer)
      return
    }
    const action = 'catalogAllow-' + ++this.#sequence
    if (layer.key === 'listing' && key === 'catalogPreview') {
      const { current, selected: item } = menu.shops
      const spec = shopEntry(current, item)
      const lookup = lookupEntry(current, item)
      if (current !== store.shop || this.previews.blocked || (!lookup && !(spec && review.permit(spec)))) return
      const rolling = !!lookup && !lookup.commit
      if (rolling && !menu.repositories?.reader) return
      menu.show('catalogReview', { preview: true, rolling, sources: [{ title: item.label, source: item.repository +
        (item.subdirectory ? '  ·  ' + item.subdirectory : '') }], action })
      this.#pending = { layer: menu.layer, store, review, item }
      return
    }
    if (layer.key !== 'catalogChecks' || !['catalogOnce', 'catalogDaily'].includes(key)) return
    const daily = key === 'catalogDaily'
    if (daily && store.blocked) return
    menu.show('catalogReview', { daily, sources: review.sources, action, remote: store !== this.included })
    this.#pending = { layer: menu.layer, store, review, daily }
  }

  #start(requests, layer, session) {
    const { store, item } = requests[0]
    if (!this.#allowed(layer, store, session) || this.busy || store.working || this.previews.working) return
    const controller = new AbortController()
    const job = this.#job = { controller, layer, item, store, session, reader: this.reader,
      repositories: this.host.menu.repositories?.reader }
    if (layer) layer.focus = 'catalogStop'
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)])
    this.finished = this.#run(requests, job, signal).finally(() => {
      if (this.#job === job) this.#job = null
      if (session && item && layer === this.host.menu.layer && session() && !signal.aborted && job.checked) {
        const action = this.host.menu.items.find(row => ['pkgInstall', 'pkgUpdate'].includes(row.key))
        if (action) layer.focus = action.key
        this.host.controllers.hub.release()
      }
      if (!this.#closed) this.host.present()
    })
    this.host.present()
  }

  async #run(requests, job, signal) {
    const { shops } = this.host.menu
    const { layer, reader, session } = job
    const budget = { remaining: 4 }
    for (const { store, review, daily, item } of requests) {
      if (this.#job !== job || reader !== this.reader || signal.aborted || !this.#allowed(layer, store, session)) break
      const state = this.#state(store), old = store.shop
      if (state.review !== review || store.working || this.previews.working) continue
      if (!layer && ((state.schedule.afterUpgrade && this.host.menu.suspended) ||
          state.schedule.delay(review, store.checked, this.now()) !== 0)) continue
      job.store = store
      const open = () => this.#job === job && reader === this.reader && this.#allowed(layer, store, session) &&
        (!item || job.repositories === this.host.menu.repositories?.reader)
      const active = () => open() &&
        (!item || (store.shop === old && shops.current === old && shops.selected === item))
      if (!active()) break
      // A one-time catalog check can satisfy the pending early check only
      // for a still-enabled, identical scope. A preview cannot change it.
      if (daily || (!item && state.schedule.matches(review) && state.schedule.afterUpgrade)) {
        try { state.schedule.save(review, this.now()) } catch {
          state.message = 'Couldn’t save the catalog schedule.'
          continue
        }
      }
      const options = { signal, active, reader, permit: review.permit, now: this.now }
      if (item) job.checked = await this.#detail(store, old, item, layer, { ...options, open, repositories: job.repositories })
      else await this.#catalog(state, !layer, options, budget)
    }
  }

  async #detail(store, shop, item, layer, options) {
    layer.previewMessage = 'Checking this listing…'
    try {
      let card
      if (lookupEntry(shop, item)) {
        const { shops } = this.host.menu
        const resolved = await this.previews.identify(store, shop, item, options)
        if (!options.open() || store.shop !== resolved.shop || shops.current !== resolved.shop ||
            layer.id !== item.id) return
        shops.identify(shop, item, resolved)
        card = shops.card
        if (!card.preview) throw new Error('Check the saved preview files')
      } else {
        card = await this.previews.refresh(shop, item, { ...options, details: true })
        if (!options.active() || !card) return
      }
      layer.photo = 0
      layer.focus = card.screenshots.length ? 'shopPreview' : 'shopAbout'
      layer.previewMessage = 'Listing checked'
      return true
    } catch (error) {
      if (options.open()) layer.previewMessage = error instanceof GitHubRateLimit ? error.message :
        'Couldn’t verify or save this preview.'
    }
  }

  async #catalog(state, automatic, options, budget) {
    const { store, shop: old } = state
    const title = store === this.included ? 'Gallery' : 'shop'
    state.message = 'Checking the ' + title + '…'
    let changed
    try { changed = await store.refresh(options) } catch (error) {
      if (options.active()) {
        state.failed = true
        const reason = error instanceof SourceMoveError || error instanceof GitHubRateLimit ?
          error.message : 'Couldn’t verify the ' + title + '.'
        state.message = reason + ' Your catalog is unchanged.'
      }
      return
    }
    if (changed) {
      this.host.menu.shops.replaceCatalog(old, store.shop)
      this.previews.clear()
    }
    if (!options.active()) return
    state.failed = false
    state.message = 'The ' + title + (changed ? ' has been updated.' : ' is up to date.')
    if (Object.values(store.shop.items ?? {}).some(item => item.sourcePending)) {
      state.message += ' Choose Review New Source in Discover to check a moved game.'
    }
    if (automatic && state.schedule.matches(this.#state(store).review)) {
      await this.previews.warm(store.shop, options, budget)
    }
  }

  stop() {
    const job = this.#job
    this.#job = null
    if (job) {
      job.controller.abort()
      if (job.item) job.layer.previewMessage = 'Check stopped.'
      else this.#state(job.store).message = 'Check stopped.'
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
