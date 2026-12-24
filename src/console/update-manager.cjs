'use strict'
const { SoftwareUpdates } = require('../updates/software.cjs')
const { shopRevision, shopEntry } = require('../runtime/shops.cjs')
const { previousCopy } = require('../runtime/recovery.cjs')
const { originalFolder } = require('../runtime/shared-project.cjs')
const { version } = require('../../package.json')

class UpdateManager {
  #serial = 0

  constructor(host, repository, copy, reveal) {
    this.host = host
    this.copy = copy
    this.reveal = reveal
    const { menu, library } = host
    this.games = menu.home.games
    this.profiles = menu.home.profiles
    this.catalogs = this.#catalogs()
    const catalog = {
      lookup: (id, key) => {
        const shop = menu.shops.source(key)
        const store = this.#store(shop)
        if (!store) return
        const item = shop?.items[id]
        const spec = shopEntry(shop, item)
        if (spec) return { spec, revision: shopRevision(shop), listing: item.entryID, instance: store.instance }
      },
      reader: () => menu.catalogChecks && !menu.catalogChecks.busy && !menu.packages?.busy ?
        menu.catalogChecks.reader : undefined,
      verify: (item, options) => {
        const shop = menu.shops.source(item.pin.shopKey)
        const store = this.#store(shop)
        if (!store || shopRevision(shop).source !== item.pin.source) throw new Error('Check the catalog again')
        return store.verify(shop, options)
      }
    }
    this.software = menu.software = new SoftwareUpdates(library, {
      version, repository, catalog, allowed: () => this.allowed(), changed: () => host.present()
    })
  }

  #store(shop) {
    const { catalogChecks, home } = this.host.menu
    const store = catalogChecks?.forShop(shop)
    if (store && !catalogChecks.unavailable(store) && !home.localShops?.blocked) return store
  }

  #catalogs() {
    return this.host.menu.home.shops.filter(shop => this.#store(shop))
  }

  allowed() {
    const { menu, active, ready, ending, log, sheetOpen, transitioning, window } = this.host
    return ready && active && !ending && !log && !sheetOpen && !transitioning && menu.phase === 'home' &&
      !window.isDestroyed() && !window.isMinimized()
  }

  sync() {
    const { menu } = this.host
    const { games, profiles } = menu.home
    const catalogs = this.#catalogs()
    const changed = this.games !== games || this.profiles !== profiles || this.catalogs.length !== catalogs.length ||
      catalogs.some((shop, index) => this.catalogs[index] !== shop)
    const software = this.software
    if (changed) {
      this.games = games
      this.profiles = profiles
      this.catalogs = catalogs
      software.refresh()
    }
    if (menu.layer?.key === 'updateReview') {
      if (changed || menu.desktopBlocked || !this.allowed()) {
        software.cancel()
        menu.back()
      }
    } else software.cancel()
    if (software.busy && !this.allowed()) software.stop()
    const layer = menu.layer
    if (layer?.key === 'updateItem' && !software.items.includes(layer.item)) {
      const replacement = software.items.find(item => layer.replacement ?
        item.direct === layer.replacement && item.id === layer.item.id : item.key === layer.item.key)
      if (replacement) {
        delete layer.replacement
        layer.item = replacement
        layer.focus = 'back'
      }
    }
    if (['updates', 'updateItem'].includes(layer?.key) && !menu.items.some(item => item.key === layer.focus)) {
      layer.focus = menu.items[0]?.key
    }
  }

  daily() {
    if (!this.host.menu.layer && this.allowed()) return this.software.daily()
  }

  action(key) {
    const { menu } = this.host
    const { layer } = menu
    if (!this.allowed() || layer?.focus !== key || !menu.items.some(row => row.key === key)) return
    const software = this.software
    if (layer.key === 'updateReview') {
      if (menu.desktopBlocked || key !== layer.action) return
      const request = layer.request
      menu.back()
      // Keep the desktop event loop available for Stop while reading.
      const result = software.approve(request)
      if (!software.busy) this.unavailable()
      result.catch(this.host.fail)
      return
    }
    const listing = layer.key === 'updates'
    if (!listing && layer.key !== 'updateItem') return
    if (key === 'updStop') return software.stop()
    if (listing && key.startsWith('updItem-')) {
      const item = software.items[Number(key.slice(8))]
      if (item) menu.show('updateItem', { item })
      return
    }
    if (listing && key === 'updIssues') return menu.problem('Managed Locally', software.issues.join('\n'))
    if (listing && key === 'updHelp') {
      return menu.problem('Local installations', 'A shared game or controller can declare a public GitHub repository. ' +
        'Manage local checkouts separately. Bundled packages update with Universal. This development build has no console update channel.')
    }
    const item = layer.item
    if (!listing && (key === 'updHide' || key === 'updMute')) {
      if (!software.toggle(item, key === 'updMute' ? 'mute' : 'hide')) this.unavailable()
      return
    }
    if (menu.desktopBlocked) return
    if (key === 'updPrevious' && !listing && item.previous !== undefined) {
      if (software.busy || !this.reveal || !software.scan.current(item)) return this.unavailable()
      try {
        this.reveal(previousCopy(this.host.library, item))
      } catch {
        this.host.toast('Couldn’t verify the previous copy. Check the recovery folder.')
      }
      return
    }
    if (key === 'updOriginal' && !listing && software.scan.original(item)) {
      if (software.busy || !this.reveal || !software.scan.current(item)) return this.unavailable()
      try { this.reveal(originalFolder(this.host.library, item)) } catch {
        this.host.toast('Couldn’t verify the original game folder. Check the project and its location.')
      }
      return
    }
    if (!listing && key === 'updInstall' && (item.direct || software.scan.project(item) || software.scan.owned(item))) {
      return menu.repositories?.update(item)
    }
    if (!listing && key === 'updInstall' && item.pin) {
      const shop = menu.shops.source(item.pin.shopKey), card = shop?.items[item.id]
      const { pending, requires } = software.detail(item)
      if (!card || requires || !pending || pending.commit !== card.commit ||
          menu.packages?.status(card, shop).reason || !menu.packages?.update(card, shop)) return
      try {
        if (software.scan.route(item) !== shopEntry(shop, card)) return this.unavailable()
      } catch { return this.unavailable() }
      menu.shops.openUpdate(shop, card)
      if (menu.point('pkgUpdate')) menu.packages.action('pkgUpdate')
      return
    }
    if (key === 'updCopy' && !listing) {
      if (!this.copy || !software.scan.current(item)) return this.unavailable()
      try {
        this.copy(item.source)
        this.host.toast('Repository URL copied')
      } catch { this.host.toast('Couldn’t copy the URL') }
      return
    }
    if (key !== 'updCheck' && !(key === 'updDaily' && listing)) return
    if (key === 'updDaily' && software.automatic) {
      if (!software.disable()) this.unavailable()
      return
    }
    const request = software.review(key === 'updDaily', item)
    if (!request) return this.unavailable()
    menu.show('updateReview', { request, action: 'updAllow-' + ++this.#serial })
  }

  unavailable() {
    this.software.refresh()
    this.host.menu.problem('Updates', 'This source or its settings changed. Refresh the library and review the source again.')
  }
}

module.exports = { UpdateManager }
