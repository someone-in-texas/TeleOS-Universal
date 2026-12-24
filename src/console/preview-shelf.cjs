'use strict'
const { createHash } = require('node:crypto')
const { PreviewStore } = require('../runtime/preview-store.cjs')
const { shopEntry, rollingEntry } = require('../runtime/shops.cjs')

// Display-only projections. Keep the original listing for identity,
// consent and wishlist decisions. Renderer addresses select image bytes
// already owned by the host, never a branch name or repository path.
class PreviewShelf {
  #store
  #media
  #entries = new Map()
  #owned = new Set()
  #lookup

  constructor(home, storage, lookup = shopEntry) {
    this.#store = new PreviewStore(storage)
    this.#media = home.media
    this.#lookup = lookup
  }

  get blocked() { return this.#store.blocked }
  get working() { return this.#store.working }

  #remember(item, spec, preview) {
    const assets = new Set()
    const asset = ({ bytes, format }) => {
      const url = 'listing/' + createHash('sha256').update(bytes).digest('hex') + '.' + format
      if (!this.#media.has(url)) this.#media.set(url, bytes)
      assets.add(url)
      return url
    }
    const { record, info, artwork, pictures, log, detail } = preview
    const cover = spec.cover?.mode !== 'override' && artwork ? asset(artwork) : item.cover
    const screenshots = spec.screenshots?.source === 'shop' ? item.screenshots :
      pictures.map(({ caption, image }) => ({ caption, src: asset(image) }))
    const display = { ...item, label: info.title, description: item.description ?? info.description,
      genre: item.genre ?? info.genre, cover, screenshots, details: detail,
      preview: { date: record.date, details: record.details, log } }
    this.#entries.set(item, { display, assets, key: record.key })
    this.#prune()
    return display
  }

  #prune() {
    const used = new Set()
    for (const [item, entry] of this.#entries) {
      if (!entry) continue
      if (!this.#store.has(entry.key)) this.#entries.delete(item)
      else for (const url of entry.assets) used.add(url)
    }
    for (const url of this.#owned) if (!used.has(url)) this.#media.delete(url)
    this.#owned = used
  }

  clear() {
    this.#entries.clear()
    this.#prune()
  }

  display(shop, item) {
    const spec = this.#lookup(shop, item) ?? rollingEntry(shop, item)
    if (!spec || this.blocked) return item
    if (!this.#entries.has(item)) {
      this.#entries.set(item, null)
      try {
        const preview = this.#store.read(spec)
        if (preview) return this.#remember(item, spec, preview)
      } catch { /* A damaged preview leaves the accepted catalog visible. */ }
    }
    return this.#entries.get(item)?.display ?? item
  }

  async identify(store, shop, item, options) {
    const resolved = await store.identify(shop, item, { ...options, previews: this.#store })
    this.clear()
    return resolved
  }

  async refresh(shop, item, options) {
    const spec = this.#lookup(shop, item)
    if (!spec || !options.active() || !options.permit(spec)) throw new Error('Review the source again')
    const preview = await this.#store.load(spec, options)
    if (!options.active() || options.signal.aborted) return
    return this.#remember(item, spec, preview)
  }

  async warm(shop, options, budget = { remaining: 4 }) {
    const { signal, active, permit, now } = options
    let count = 0
    for (const id of shop.shelves?.[0]?.ids.slice(0, 4) ?? []) {
      if (signal.aborted || !active() || this.blocked || budget.remaining <= 0) break
      const item = shop.items[id]
      const spec = this.#lookup(shop, item)
      if (!spec || !permit(spec)) continue
      const date = this.display(shop, item).preview?.date
      if (date && now() - date < 86400000) continue
      budget.remaining--
      try {
        const card = await this.refresh(shop, item, { ...options, details: false })
        if (card) count++
      } catch { /* A missing card cannot invalidate the accepted catalog. */ }
    }
    return count
  }
}

module.exports = { PreviewShelf }
