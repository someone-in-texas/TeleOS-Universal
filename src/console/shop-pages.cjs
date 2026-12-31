'use strict'
const { Discovery } = require('./discovery.cjs')
const { ShopTrust } = require('./shop-trust.cjs')
const { shopPanel } = require('./shop-panels.cjs')
const { gallerySeed, shopEntry, shopRevision, rollingEntry } = require('../runtime/shops.cjs')
const { shopKey } = require('../updates/approvals.cjs')

const clamp = (i, length) => Math.max(0, Math.min(i, length - 1))
const browsing = new Set(['shop', 'browseShop', 'shopWishes', 'shops', 'listing'])
const cursor = value => Number(value.slice(value.lastIndexOf('-') + 1))

class ShopPages {
  constructor(menu) {
    this.menu = menu
    this.data = new Discovery(menu.home, menu.storage)
    this.trust = new ShopTrust(menu.storage)
    this.positions = new Map()
    this.index = this.stores.indexOf(this.data.selected)
    this.wishCursor = 0
  }

  get stores() { return this.menu.home.shops }
  get gallery() { return this.stores.find(gallerySeed) }
  source(key) {
    return this.stores.find(shop => {
      const revision = shopRevision(shop)
      return revision && shopKey(revision) === key
    })
  }
  // Include unavailable subscriptions even when there is nothing to browse.
  // Only the opaque source key and channel select the scope of an action.
  get sources() {
    const { home, catalogChecks } = this.menu
    const shops = this.stores
    const list = []
    if (catalogChecks?.gallery?.registered && !this.gallery) {
      list.push({ kind: 'gallery', button: 'manageGallery', entry: { name: 'Game Gallery' } })
    }
    for (const [i, shop] of shops.entries()) {
      if (['public', 'local', 'example'].includes(shop.channel)) continue
      list.push({ kind: gallerySeed(shop) ? 'gallery' : 'included', button: 'manageIncluded-' + i, shop, entry: shop })
    }
    for (const [kind, prefix, records] of [['local', 'manageLocal-', home.localShops],
      ['public', 'managePublic-', home.publicShops]]) {
      for (const [i, entry] of (records?.descriptors || []).entries()) {
        const shop = shops.find(s => s.channel === kind && s.key === entry.key)
        list.push({ kind, button: prefix + i, entry, shop })
      }
    }
    for (const [i, shop] of shops.entries()) {
      if (shop.channel === 'example') list.push({ kind: 'example', button: 'manageIncluded-' + i, shop, entry: shop })
    }
    return list
  }

  managerSelection(source) {
    if (!source) {
      const list = this.sources
      source = list.find(s => s.shop && s.shop === this.current) || list[0]
    }
    return { kind: source?.kind, source: source?.entry.key }
  }

  manage(source) {
    const { menu } = this
    if (menu.layer?.key !== 'shops' || !source ||
        (source.kind === menu.layer.kind && source.entry.key === menu.layer.source)) return
    if (source.shop) this.index = this.stores.indexOf(source.shop)
    // Replace the layer so a dialog opened on another shop cannot apply.
    menu.show('shops', this.managerSelection(source))
  }

  get managed() {
    const layer = this.menu.layers.findLast(l => l.key === 'shops')
    if (!layer) return this.gallery
    if (layer.kind === 'public') return this.stores.find(s => s.channel === 'public' && s.key === layer.source)
    if (layer.kind === 'gallery' && this.gallery?.key === layer.source) return this.gallery
  }
  get active() { return this.menu.layers.some(layer => browsing.has(layer.key)) }
  get current() { return this.stores[this.index] || this.stores[0] }
  get detail() { return this.menu.layers.find(layer => layer.key === 'listing') }
  get selected() { return this.current?.items[this.detail?.id] }
  get card() { return this.display(this.current, this.selected) }
  identify(shop, item, next) {
    const memory = this.positions.get(shop)
    if (memory) {
      for (const [key, id] of memory.choices) {
        if (id === item.id) memory.choices.set(key, next.item.id)
      }
      this.positions.delete(shop)
      this.positions.set(next.shop, memory)
    }
    this.detail.id = next.item.id
  }

  display(shop, item) { return this.menu.catalogChecks?.previews.display(shop, item) ?? item }
  offer(shop, item) {
    const link = rollingEntry(shop, item)
    if (!link) return this.menu.software?.shopOffer(shopEntry(shop, item))
    const card = this.display(shop, item)
    if (card.preview) return this.menu.software?.shopOffer(link, card.details)
  }
  get shelves() {
    const shop = this.current
    if (!shop) return []
    if (!shopRevision(shop)) return this.data.shelves(shop)
    const updates = new Set(Object.values(shop.items).filter(item => this.offer(shop, item)).map(item => item.id))
    return this.data.shelves(shop, updates, item => this.display(shop, item))
  }
  get matches() { return this.data.wishlist.matches(this.stores) }
  get refreshPage() {
    const { current, menu } = this
    const local = menu.home.localShops
    if (menu.catalogChecks?.forShop(current)) return 'catalogChecks'
    if (current?.channel === 'local' && !local?.blocked &&
        local?.descriptors.some(entry => entry.key === current.key)) return 'localShop'
  }

  // Opening a shelf control never starts a transfer or reads a project.
  // The regular source review and windowed desktop checks still apply.
  refresh() {
    const { menu } = this
    if (menu.layer?.key !== 'browseShop') return
    const page = this.refreshPage
    if (page) delete menu.layer.tool
    if (page === 'catalogChecks') menu.show(page)
    if (page === 'localShop') {
      const source = this.current.key
      menu.show(page, { source, fromShelf: true })
      menu.point(menu.desktopBlocked ? 'back' : 'refreshLocalShop')
    }
  }

  replaceCatalog(previous, next) {
    const memory = this.positions.get(previous)
    this.positions.delete(previous)
    if (!memory || !next) return
    // Only transfer cursor positions, never permissions. Drop removed
    // entries so a changing catalog cannot grow this map indefinitely.
    const keys = new Set(this.data.shelves(next).map(s => s.key))
    keys.add('filter/updates')
    keys.add(memory.key) // sync can find this item in another collection.
    for (const [key, id] of memory.choices) {
      if (!keys.has(key) || !Object.hasOwn(next.items, id)) memory.choices.delete(key)
    }
    this.positions.set(next, memory)
  }

  get localSelection() {
    const layer = this.menu.layer
    if (layer?.key === 'localShop' || (layer?.key === 'shops' && layer.kind === 'local')) {
      return this.stores.find(shop => shop.channel === 'local' && shop.key === layer.source)
    }
    if (['shop', 'browseShop', 'shopCollections', 'listing', 'shopAbout', 'shopPreview'].includes(layer?.key) &&
        this.current?.channel === 'local') return this.current
  }

  get track() {
    if (!this.active || ['shops', 'localShop', 'repository', 'repositoryReview',
      'shopWishes', 'shopReview', 'trustReview',
      'catalogChecks', 'catalogReview', 'packageReview', 'packagePad']
      .includes(this.menu.layer?.key)) return
    return this.current?.art.music
  }

  changed(kind, key) {
    const { menu } = this
    if (kind === 'refresh' && menu.layer?.fromShelf && this.current?.key === key) {
      const previous = [...this.positions.keys()].find(store => store.key === key)
      this.replaceCatalog(previous, this.current)
      menu.back()
      return true
    }
    for (const store of this.positions.keys()) {
      if (!this.stores.includes(store)) this.positions.delete(store)
    }
    while (['localShop', 'shops'].includes(menu.layer?.key)) menu.back()
    this.index = Math.max(0, this.stores.findIndex(shop => shop.key === key))
    menu.show('shop')
    return this.save(() => this.data.subscription(kind, key, this.current))
  }

  save(action) {
    try {
      action()
      return true
    } catch (error) {
      this.menu.toast = error.message
      return false
    }
  }

  choose(index) {
    if (this.stores[index]) {
      this.index = index
      this.menu.layer.focus = 'store-' + index
    }
  }

  point(layer, key) {
    delete layer.tool
    if (layer.key === 'shop' && key.startsWith('store-')) this.choose(cursor(key))
    if (key.startsWith('item-')) {
      const index = cursor(key)
      if (layer.key === 'shopWishes') this.wishCursor = index
      if (layer.key === 'browseShop') this.focusItem(layer, this.shelves[layer.shelf], index)
    }
  }

  // Settings can open the manager and browse a different shelf in the
  // very same shop. Save only the cursor, never a trust decision or review.
  bookmark() {
    if (!this.active || !this.current) return
    const memory = this.positions.get(this.current)
    return { store: this.current, shelf: memory?.key, item: memory?.choices.get(memory.key), wish: this.wishCursor }
  }

  restore({ store, shelf, item, wish }) {
    const index = this.stores.indexOf(store)
    if (index < 0) {
      this.menu.show('shop')
      return
    }
    this.index = index
    this.wishCursor = wish
    const memory = this.positions.get(store)
    if (memory && shelf && item) {
      memory.key = shelf
      memory.choices.set(shelf, item)
    }
    const layer = this.menu.layer
    if (layer?.key === 'shop' && layer.focus?.startsWith('store-')) this.choose(index)
  }

  start(layer) {
    if (layer.key === 'shop') {
      if (this.current) this.choose(this.stores.indexOf(this.current))
    } else if (layer.key === 'browseShop') {
      if (!this.positions.has(this.current)) this.positions.set(this.current, { choices: new Map() })
      const last = this.positions.get(this.current)
      const shelves = this.shelves
      this.shelf(shelves.findIndex(s => s.key === last.key), shelves)
    } else if (layer.key === 'shopWishes' && this.matches.length) {
      this.menu.point('item-' + clamp(this.wishCursor, this.matches.length))
    }
  }

  // The host already has the collection for a directional step. Avoid
  // rebuilding its filters and visible cards just to select a known row.
  focusItem(layer, shelf, index) {
    if (!shelf?.ids.length) return
    const memory = this.positions.get(this.current)
    layer.selection = clamp(index, shelf.ids.length)
    layer.focus = 'item-' + layer.selection
    memory.key = shelf.key
    memory.choices.set(shelf.key, shelf.ids[layer.selection])
  }

  shelf(index, shelves = this.shelves) {
    const layer = this.menu.layer
    delete layer.tool
    layer.shelf = clamp(index, shelves.length)
    const next = shelves[layer.shelf]
    if (!next) return
    const memory = this.positions.get(this.current)
    this.focusItem(layer, next, next.ids.indexOf(memory.choices.get(next.key)))
  }

  // A preview or installation can add, reorder or remove a filter while
  // the listing is open. Keep the same package selected where possible.
  sync() {
    const layer = this.menu.layer
    if (layer?.key !== 'browseShop') return
    const memory = this.positions.get(this.current)
    if (!memory?.key) return this.start(layer)
    const shelves = this.shelves
    const id = memory.choices.get(memory.key)
    let index = shelves.findIndex(s => s.key === memory.key)
    if (index < 0) index = shelves.findIndex(s => s.key === 'filter/installed' && s.ids.includes(id))
    if (index < 0) index = shelves.findIndex(s => s.ids.includes(id))
    const shelf = shelves[Math.max(0, index)]
    if (!shelf) {
      delete layer.tool
      layer.shelf = layer.selection = 0
      if (layer.focus !== 'back') layer.focus = this.refreshPage ? 'checkShop' : 'back'
      return
    }
    const previous = shelf.ids.indexOf(id)
    layer.shelf = Math.max(0, index)
    this.focusItem(layer, shelf, previous < 0 ? layer.selection ?? 0 : previous)
  }

  visit() {
    if (this.current) this.save(() => this.data.visit(this.current))
  }

  leaving(layer) {
    if (layer?.key === 'browseShop' || (layer?.key === 'listing' && layer.fromWishlist)) this.visit()
    if (layer?.key === 'listing' && layer.fromUpdates) this.index = layer.origin
  }

  close() {
    if (this.menu.layers.some(l => l.key === 'browseShop' || (l.key === 'listing' && l.fromWishlist))) this.visit()
    if (this.detail?.fromUpdates) this.index = this.detail.origin
  }

  browse(index) {
    if (!this.stores[index]) return
    this.index = index
    this.menu.show('browseShop', { shelf: 0 })
    this.save(() => this.data.enter(this.current))
  }

  changes() {
    const shop = this.managed
    if (!shop || !Object.values(shop.items).some(item => item.sourcePending)) return
    this.browse(this.stores.indexOf(shop))
    const shelves = this.shelves
    const index = shelves.findIndex(shelf => shelf.key === 'filter/sources')
    if (index < 0) return
    this.shelf(index, shelves)
    if (shelves[index].ids.length === 1) this.open(0)
  }

  wishes() {
    if (this.menu.layer.key === 'browseShop') this.menu.back()
    this.wishCursor = 0
    this.menu.show('shopWishes')
  }

  openUpdate(shop, item) {
    const origin = this.index
    this.index = this.stores.indexOf(shop)
    this.menu.show('listing', { id: item.id, photo: 0, origin, fromUpdates: true })
  }

  open(index) {
    const { layer } = this.menu
    if (layer.key === 'shopWishes') {
      const match = this.matches[index]
      if (!match) return
      if (!match.listing) {
        this.menu.toast = 'Unavailable. Reconnect the shop or remove this saved item.'
        return
      }
      this.index = this.stores.indexOf(match.shop)
      this.save(() => this.data.enter(match.shop))
      // Returning through Wishlist keeps the original bookmark selected.
      // The shop itself reopens on the listing's first collection.
      const shelf = this.shelves.find(s => s.ids.includes(match.listing.id))
      if (shelf) {
        const position = this.positions.get(match.shop) || { choices: new Map() }
        position.key = shelf.key
        position.choices.set(shelf.key, match.listing.id)
        this.positions.set(match.shop, position)
      }
      this.menu.show('listing', { id: match.listing.id, photo: 0, fromWishlist: true })
    } else {
      const id = this.shelves[layer.shelf]?.ids[index]
      if (id) this.menu.show('listing', { id, photo: 0 })
    }
  }

  toggle() {
    const { layer } = this.menu
    const item = layer.key === 'listing' ? this.selected :
      this.current.items[this.shelves[layer.shelf]?.ids[layer.selection]]
    if (item && this.save(() => this.data.wish(this.current, item))) {
      this.menu.toast = this.data.wishlist.contains(this.current, item) ? 'Added to Wishlist' : 'Removed from Wishlist'
    }
  }

  remove(index) {
    const id = this.matches[index]?.item.id
    if (!id || !this.save(() => this.data.remove(id))) return
    const size = this.data.wishlist.size
    this.wishCursor = clamp(index, size)
    this.menu.point(size ? 'item-' + this.wishCursor : 'back')
    this.menu.toast = 'Removed from Wishlist'
  }

  photo(delta) {
    const count = this.card?.screenshots?.length
    if (count) this.detail.photo = (this.detail.photo + delta + count) % count
  }

  // Locked buttons still occupy their cells. A vertical step may use
  // the other column in the adjacent row, but never skip a whole row.
  moveButton(delta, horizontal) {
    const { layer } = this.menu
    const { rows } = shopPanel(this.menu, layer)
    const index = rows.findIndex(row => row.key === layer.focus)
    if (index < 0) return
    if (horizontal) {
      for (let i = index + delta; rows[i]; i += delta) {
        if (!rows[i].disabled) {
          layer.focus = rows[i].key
          return
        }
      }
    } else {
      const next = index + delta * 2
      const target = [rows[next], rows[next ^ 1]].find(row => row && !row.disabled)
      if (target) layer.focus = target.key
    }
  }

  // Header and thumbnail clicks leave the action cursor alone.
  // Removal is available only on a currently displayed bookmark.
  shopClick(key) {
    const { menu } = this
    const page = menu.layer?.key
    if (page === 'shops' && key.startsWith('manage')) {
      const { start } = shopPanel(menu, menu.layer).manager
      this.manage(this.sources.slice(start, start + 4).find(s => s.button === key))
      return true
    }
    if (!['listing', 'shopPreview', 'shopAbout', 'shopWishes', 'browseShop', 'shops'].includes(page)) return false
    if (key === 'discover') {
      while (['shopAbout', 'shopPreview', 'listing', 'browseShop', 'shopWishes', 'shops'].includes(menu.layer?.key)) menu.back()
      if (menu.layer?.key !== 'shop') menu.show('shop')
    } else if ((page === 'browseShop' || page === 'listing') && key === 'shopBack') {
      menu.back()
    } else if (page === 'browseShop' && key === 'checkShop') {
      this.refresh()
    } else if (page === 'browseShop' && key === 'collections') {
      if (this.shelves.length > 1) {
        const { shelf } = menu.layer
        menu.show('shopCollections')
        menu.point('collection-' + shelf)
      }
    } else if (page === 'shopWishes' && /^unwish-(0|[1-9]\d{0,3})$/.test(key)) {
      const { start, cards } = shopPanel(menu, menu.layer).shop
      const index = cursor(key)
      if (!this.data.readOnly && index >= start && index < start + cards.length) this.remove(index)
    } else if (page === 'listing' && key === 'wish') {
      if (!this.data.readOnly) this.toggle()
    } else if (page === 'listing' && key === 'enlarge') {
      if (this.card.screenshots?.[this.detail.photo]) menu.show('shopPreview')
    } else if (page === 'listing' && /^thumbnail-[0-7]$/.test(key)) {
      const index = cursor(key)
      if (this.card.screenshots?.[index]) this.detail.photo = index
    } else return false
    return true
  }

  // The toolbar sits above a shelf or the first enabled row of actions.
  // Keep the underlying cursor for Down and B, even after a wishlist edit.
  get tools() {
    const { menu } = this
    const browse = menu.layer?.key === 'browseShop'
    if (!browse && menu.layer?.key !== 'listing') return []
    const items = []
    if (menu.shopTrack) items.push('music')
    if (!this.data.readOnly) items.push('wish')
    if (browse && this.refreshPage) items.push('refresh')
    items.push('back')
    return items
  }

  toolbar(command) {
    const { menu } = this
    const { layer } = menu
    const browse = layer.key === 'browseShop'
    if (!browse && layer.key !== 'listing') return false
    if (!layer.tool && command === 'up') {
      if (browse) {
        if (layer.shelf || !layer.focus?.startsWith('item-')) return false
      } else {
        const rows = menu.rows
        const index = rows.findIndex(row => row.key === layer.focus)
        if (index < 0 || rows.slice(0, index - index % 2).some(row => !row.disabled)) return false
      }
      const tools = this.tools
      layer.tool = tools.includes('wish') ? 'wish' : tools[0]
      return true
    }
    if (!layer.tool) return false
    if (command === 'next' || command === 'previous') {
      delete layer.tool
      return false
    }
    if (!['select', 'back', 'up', 'down', 'left', 'right'].includes(command)) return false
    const tools = this.tools
    const index = tools.indexOf(layer.tool)
    if (index < 0 || command === 'back' || command === 'down') delete layer.tool
    else if (command === 'left' || command === 'right') {
      layer.tool = tools[clamp(index + (command === 'right' ? 1 : -1), tools.length)]
    } else if (command === 'select') {
      if (layer.tool === 'music') return menu.toggleShopMusic() || true
      else if (layer.tool === 'wish') this.toggle()
      else if (layer.tool === 'refresh') this.refresh()
      else menu.back()
    }
    return true
  }

  move(action) {
    const { layer } = this.menu
    const forward = ['right', 'down', 'next'].includes(action)
    const delta = forward ? 1 : -1
    const horizontal = ['left', 'right'].includes(action)
    const shoulder = ['previous', 'next'].includes(action)
    switch (layer.key) {
      case 'shops': {
        if (horizontal) {
          const choices = this.menu.items.filter(item => item.key !== 'back')
          const index = choices.findIndex(item => item.key === layer.focus)
          if (choices.length) layer.focus = choices[clamp(index + delta, choices.length)].key
        } else {
          const list = this.sources
          const index = list.findIndex(s => s.kind === layer.kind && s.entry.key === layer.source)
          this.manage(list[clamp(index + delta, list.length)])
        }
        return true
      }
      case 'shop': {
        const controls = this.menu.items.map(item => item.key).filter(key => !key.startsWith('store-') &&
          key !== 'enterShop' && key !== 'openManager')
        const position = controls.indexOf(layer.focus)
        if (shoulder) this.choose(clamp(this.index + delta, this.stores.length))
        else if (position >= 0) {
          const next = position + (['right', 'up'].includes(action) ? 1 : -1)
          if (next < 0 && !this.current) this.menu.point('openManager')
          else if (next < 0) this.choose(this.index)
          else if (next < controls.length) this.menu.point(controls[next])
        } else if (action === 'up' || (action === 'right' && this.index + 1 >= this.stores.length)) {
          this.menu.point(controls[0])
        } else if (horizontal) this.choose(this.index + delta)
        return true
      }
      case 'browseShop': {
        const shelves = this.shelves
        if (!shelves.length) {
          this.menu.point(forward || !this.refreshPage ? 'back' : 'checkShop')
          return true
        }
        if (!horizontal) this.shelf(layer.shelf + delta, shelves)
        else this.focusItem(layer, shelves[layer.shelf], (layer.selection ?? 0) + delta)
        return true
      }
      case 'shopCollections': {
        const index = cursor(layer.focus) + delta * (shoulder ? 5 : 1)
        this.menu.point('collection-' + clamp(index, this.shelves.length))
        return true
      }
      case 'shopWishes': {
        const length = this.data.wishlist.size
        if (length) this.menu.point('item-' + clamp(this.wishCursor + delta * (shoulder ? 5 : 1), length))
        return true
      }
      case 'listing':
        if (shoulder) this.photo(delta)
        else this.moveButton(delta, horizontal)
        return true
      case 'shopPreview':
        this.photo(delta)
        return true
      case 'shopAbout':
        layer.page = clamp(layer.page + delta, layer.count)
        return true
      default: return false
    }
  }

  shortcut(command) {
    const { layer } = this.menu
    if (command === 'close' && layer.key === 'browseShop') {
      this.refresh()
      return true
    }
    if (command === 'previous' || command === 'next') return this.move(command)
    if (command === 'details') {
      if (layer.key === 'shop') this.wishes()
      else if (['browseShop', 'listing'].includes(layer.key)) this.toggle()
      else if (layer.key === 'shopWishes') this.remove(this.wishCursor)
      return true
    }
    return false
  }
}

module.exports = { ShopPages }
