'use strict'
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { directory, info } = require('../packages/files.cjs')
const { installGame } = require('../packages/install.cjs')
const { check } = require('../packages/xml.cjs')
const { orbitRoot, orbitSource, presentShop, localOffer } = require('../runtime/shops.cjs')
const { unused, gameLock, relayID, relayPrefix } = require('../runtime/library.cjs')

// A selection identifies a candidate. Only an in-memory review in the
// same foreground window can authorize that exact candidate once.
class ShopManager {
  #pending
  #sequence = 0

  constructor(host) { this.host = host }

  available(layer) {
    const { menu, profiles, live, capture, gallery } = this.host
    return profiles.available(layer) && !live && !menu.suspended && !profiles.busy &&
      !capture.pending.size && !gallery.saving
  }

  current(request) {
    const { menu } = this.host
    return !!request && this.available(request.layer) && menu.shops.current === request.shop &&
      menu.shops.selected === request.item && menu.shops.detail === request.listing &&
      localOffer(request.shop, request.item)
  }

  sync() {
    const { menu } = this.host
    if (menu.layer?.key !== 'shopReview') this.#pending = null
    else if (!this.current(this.#pending)) {
      this.#pending = null
      menu.back()
    }
  }

  verify(request) {
    check(this.current(request))
    const { menu, root, storage } = this.host
    const { item, shop, mapping, identity } = request
    const destination = mapping ? storage.controllerFolder() : storage.cartridgeFolder()
    directory(destination, identity)
    const data = orbitSource(root)
    const fresh = presentShop({ get: name => data.get(orbitRoot + name) }, new Map(), 'example')
    check(isDeepStrictEqual(shop, fresh) && isDeepStrictEqual(item, fresh.items[item.id]))
    check(unused(storage, menu.home, item.id))
    return data
  }

  previewController(item) {
    const { root, profiles } = this.host
    const file = path.join(path.dirname(root), 'orbit', orbitRoot, item.folder, 'Controller.xml')
    const view = profiles.catalog.preview(file, item.details.manifest)
    check(view.id === item.id && view.name === item.label && view.version === item.details.version)
    return view
  }

  review() {
    const { menu, storage } = this.host
    const layer = menu.layer
    const { current: shop, selected: item } = menu.shops
    if (layer?.key !== 'listing' || !localOffer(shop, item) || !this.available(layer)) return
    const mapping = item.kind === 'controller'
    const root = mapping ? storage.controllerFolder() : storage.cartridgeFolder()
    const request = { layer, listing: layer, shop, item, mapping, identity: directory(root) }
    this.verify(request)
    if (mapping) {
      this.previewController(item)
      this.host.profiles.catalog.cancel()
    } else check(!info(path.join(root, relayID)))
    const review = Object.freeze({ label: item.label, id: item.id, mapping, version: item.details.version,
      publisher: shop.publisher, shop: shop.name, cover: item.cover, key: 'installShop-' + (++this.#sequence) })
    menu.show('shopReview', { review })
    this.#pending = { ...request, layer: menu.layer, review }
  }

  install() {
    const request = this.#pending
    this.#pending = null
    const { menu, profiles, library, storage } = this.host
    if (!request || menu.layer !== request.layer || request.review !== menu.layer.review) return
    const data = this.verify(request)
    const approve = () => { this.verify(request); return true }
    const { item } = request
    if (request.mapping) {
      const profile = this.previewController(item)
      profiles.refresh(profiles.catalog.install(profile, approve))
    } else {
      const files = new Map(Object.keys(gameLock).map(key => [key,
        data.get(['LICENSE', 'NOTICE'].includes(key) ? key : relayPrefix + key)]))
      installGame(storage.cartridgeFolder(), relayID, files, gameLock, approve)
      const keep = menu.home.game.id
      library.refresh()
      menu.realign(keep)
      check(menu.games.some(game => game.id === item.id))
    }
    menu.back()
    menu.point(request.mapping ? 'shopAbout' : 'play')
    const restart = request.mapping && menu.controllerMode
    this.host.toast(item.label + (restart ? ' installed. Restart to use the mapping.' : ' installed'))
  }

  action(effect) {
    const { menu, profiles } = this.host
    try {
      if (effect === 'reviewShop') this.review()
      if (effect === 'installShop') this.install()
    } catch {
      this.#pending = null
      profiles.catalog.cancel()
      if (menu.layer?.key === 'shopReview') menu.back()
      menu.problem('Check the local package', 'Check the source, available space and existing library folders. ' +
        'Refresh before trying again. Existing files will never be replaced.')
    } finally {
      this.sync()
    }
  }
}

module.exports = { ShopManager }
