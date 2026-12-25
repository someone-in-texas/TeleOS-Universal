'use strict'
const path = require('node:path')
const { check } = require('../packages/xml.cjs')
const { directory, info } = require('../packages/files.cjs')
const { recheck } = require('../packages/tree.cjs')
const { discard } = require('../packages/install.cjs')
const { publishNew } = require('../runtime/new-copy.cjs')
const { personalOffer } = require('../runtime/shops.cjs')
const { packageJob } = require('../runtime/shop-copy.cjs')
const { receipt } = require('../runtime/game-copies.cjs')
const { unused } = require('../runtime/library.cjs')

// A review is local to the selected shop, listing, destination and
// foreground session. Only the host keeps paths and approval state.
class PersonalInstall {
  #request
  #work
  #closed = false

  constructor(manager) {
    this.manager = manager
    this.host = manager.host
  }

  current(request) {
    const { menu, navigation } = this.host
    const pages = menu.shops
    return !!request && request === this.#request && !this.#closed &&
      this.manager.available(request.layer) && pages.detail === request.listing &&
      pages.current === request.shop && pages.selected === request.item &&
      personalOffer(request.shop, request.item)?.reason === '' &&
      (!request.job || navigation === request.job.navigation) &&
      (!request.review || request.review === request.layer.review)
  }

  cancel() {
    const request = this.#request
    this.#request = null
    if (!request) return
    request.layer.working = false
    request.job?.controller.abort()
  }

  sync() {
    const request = this.#request
    if (request && !this.current(request)) {
      this.cancel()
      const { menu } = this.host
      if (request.listing === menu.shops.detail &&
          (menu.shops.current !== request.shop || menu.shops.selected !== request.item)) {
        // The parent listing no longer belongs to the visible catalog.
        // Return to the selector without marking another shop as visited.
        menu.show('shop')
        this.host.toast('Shop changed. Choose a listing again.')
      }
    }
    return !!this.#request?.review
  }

  async close() {
    this.#closed = true
    this.cancel()
    await this.#work
  }

  checkDestination(request, staged = false) {
    const { menu, storage, library } = this.host
    const { item, mapping } = request
    check(this.current(request))
    const root = mapping ? storage.controllerFolder() : storage.cartridgeFolder()
    const { dev, ino } = directory(root, request.origin)
    if (!request.origin) {
      request.root = root
      request.origin = { dev, ino }
    }
    check(request.root === root && unused(storage, menu.home, item.id))
    if (mapping) storage.checkCurrent()
    else {
      library.copies.available(item.id)
      if (!staged) check(!info(path.join(root, item.id)))
    }
  }

  profile(request) {
    const { item, folder } = request
    const profile = this.host.profiles.catalog.preview(path.join(folder, 'Controller.xml'), item.details.manifest)
    check(profile.id === item.id && profile.name === item.label && profile.version === item.details.version)
    return profile
  }

  show(request, checked) {
    const { menu, profiles } = this.host
    const { shop, item, mapping } = request
    if (mapping) {
      try { this.profile(request) } finally { profiles.catalog.cancel() }
    }
    const review = Object.freeze({ label: item.label, id: item.id, mapping, version: item.details.version,
      publisher: shop.publisher, shop: shop.name, cover: item.cover, key: this.manager.nextKey(),
      files: checked.count, bytes: checked.size, network: item.details.network })
    menu.show('shopReview', { review })
    Object.assign(request, { checked, review, layer: menu.layer })
  }

  activate(request, result, live) {
    const { menu, profiles, library } = this.host
    const { item, shop, mapping, checked } = request
    const verify = () => {
      this.checkDestination(request, !mapping)
      if (mapping) recheck(result.records)
      return live.verify()
    }
    if (mapping) {
      const profile = this.profile(request)
      profiles.refresh(profiles.catalog.install(profile, verify))
    } else {
      const record = receipt(shop, item, checked.digest, checked.runtime)
      const keep = menu.home.game?.id
      publishNew(library.storage, result.stage, item.id, 'direct', verify,
        write => library.copies.reserve(record, write))
      library.refresh()
      menu.realign(keep)
      check(menu.games.some(game => game.id === item.id))
    }
    this.cancel()
    menu.back()
    menu.point(mapping ? 'shopAbout' : 'play')
    this.host.toast(item.label + (mapping && menu.controllerMode ? ' installed. Restart to use the mapping.' : ' installed'))
  }

  async run(request) {
    const { host } = this
    const { menu, management } = host
    const { shop, item, layer, checked } = request
    const controller = new AbortController()
    const live = () => management.library.check(shop, controller.signal, item)
    request.job = { controller, navigation: host.navigation }
    layer.working = true
    let result
    try {
      if (checked) layer.focus = 'back'
      host.present()
      this.checkDestination(request)
      const source = await live()
      this.checkDestination(request)
      source.verify()
      if (!checked) {
        request.folder = source.folder
        request.source = directory(source.folder)
      }
      check(source.folder === request.folder)
      directory(source.folder, request.source)
      result = await packageJob({ id: item.id, kind: item.kind, folder: request.folder, manifest: item.details.manifest,
        review: checked, root: request.root, origin: request.origin }, controller.signal)
      check(this.current(request))
      source.verify()
      if (!checked) {
        this.checkDestination(request)
        this.show(request, result)
      } else {
        const fresh = await live()
        check(this.current(request) && fresh.folder === request.folder)
        directory(fresh.folder, request.source)
        this.activate(request, result, fresh)
      }
    } catch {
      if (this.current(request)) {
        if (checked) menu.back()
        this.cancel()
        if (menu.storage.values.pendingExchange?.format === 2) {
          menu.problem('Installation paused', 'Keep the installation files. Review the interrupted installation in Settings → Updates.')
        } else menu.problem('Check the local package', 'Check the source and your library for changes or conflicting IDs. ' +
          'Refresh the project in Manage Shops before trying again. Existing files will stay in place.')
      }
    } finally {
      layer.working = false
      request.job = undefined
      discard(result?.stage)
    }
  }

  async action(effect) {
    const { menu } = this.host
    const { layer } = menu
    if (this.#closed || this.#work || !this.manager.available(layer)) return
    if (effect === 'reviewShop') {
      const { current: shop, selected: item } = menu.shops
      if (layer?.key !== 'listing' || layer.focus !== 'reviewShop' || personalOffer(shop, item)?.reason !== '') return
      this.#request = { shop, item, layer, listing: layer, mapping: item.kind === 'controller' }
    } else if (effect !== 'installShop' || !this.current(this.#request) || layer?.key !== 'shopReview' ||
      !this.#request.checked || layer.focus !== this.#request.review.key) return
    try {
      this.#work = this.run(this.#request)
      await this.#work
    } finally {
      this.#work = null
      this.manager.sync()
    }
  }
}

module.exports = { PersonalInstall }
