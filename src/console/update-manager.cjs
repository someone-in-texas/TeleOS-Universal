'use strict'
const { SoftwareUpdates } = require('../updates/software.cjs')
const { shopRevision, shopEntry } = require('../runtime/shops.cjs')
const { previousCopy } = require('../runtime/recovery.cjs')
const { reviewExchange, restoreExchange } = require('../runtime/restore-export.cjs')
const { reviewPublication, finishPublication } = require('../runtime/resume-install.cjs')
const { originalFolder } = require('../runtime/shared-project.cjs')
const { version } = require('../../package.json')

class UpdateManager {
  #serial = 0
  #github
  #loginJob
  #launch = false

  constructor(host, repository, copy, reveal, github) {
    this.host = host
    this.#github = github
    this.copy = copy
    this.reveal = reveal
    const { menu, library } = host
    this.interruption = menu.storage.values.pendingExchange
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
      version, repository, catalog, login: github?.access, offline: host.offlineChecks, allowed: () => this.allowed(), changed: () => host.present()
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

  #reviewingLogin(layer) {
    const { menu, sheetOpen, window } = this.host
    return menu.layer === layer && layer.focus === 'updLogin' && !menu.desktopBlocked && !this.software.busy &&
      !window.isDestroyed() && !window.isFullScreen() &&
      (sheetOpen ? !menu.checkingLogin : this.allowed() && window.isFocused())
  }

  #cancelLogin() {
    const job = this.#loginJob
    if (!job) return
    this.#loginJob = undefined
    this.host.menu.checkingLogin = false
    job.controller.abort()
    this.#github.access.disable()
  }

  async #configureLogin(layer) {
    const { menu } = this.host
    if (!this.#github || menu.desktopBlocked) return
    if (this.#loginJob) return this.#cancelLogin()
    const { access, confirm } = this.#github
    if (access.approval) {
      this.software.stop()
      access.disable()
      return
    }
    if (!this.#reviewingLogin(layer)) return
    const job = this.#loginJob = { layer, controller: new AbortController() }
    const current = () => job === this.#loginJob && !this.host.sheetOpen && this.#reviewingLogin(layer)
    try {
      const answer = await confirm({
        type: 'question', message: 'Use your GitHub CLI login?',
        detail: 'Use the active github.com account for direct public and private imports and updates, including automatic checks if enabled. ' +
          'Universal asks gh for a token when needed and never saves it. Shops stay anonymous. ' +
          'Access ends when you turn it off or quit.',
        buttons: ['Cancel', 'Enable Access'], defaultId: 0, cancelId: 0, noLink: true
      })
      if (answer?.response !== 1 || !current()) return
      menu.checkingLogin = true
      this.host.present()
      await access.enable(job.controller.signal)
      if (job === this.#loginJob && !current()) access.disable()
    } catch {
      if (current()) menu.problem('GitHub CLI', 'Check the selected GitHub CLI and your github.com login. Access is off.')
    } finally {
      if (job === this.#loginJob) {
        this.#loginJob = undefined
        menu.checkingLogin = false
        this.host.present()
      }
    }
  }

  close() {
    this.software.stop()
    this.#cancelLogin()
    this.#github?.access.disable()
  }

  #recoveryReason() {
    const { library, menu, live, capture, photos, gallery, profiles, gamesManager } = this.host
    const pending = menu.storage.values.pendingExchange
    const { channels } = library
    if (pending?.format === 2 ? pending.channel !== 'direct' && (!channels?.read || channels.readOnly) :
      !channels?.exchange) return 'Needs channel helper'
    if (menu.desktopBlocked) return 'Windowed desktop only'
    if (live || menu.suspended) return 'Close the game first'
    if (capture.pending.size || photos.writes?.size || gallery.saving) return 'Saving photo'
    if (menu.software.busy || menu.catalogChecks?.busy || menu.packages?.busy || menu.repositories?.busy ||
        profiles.busy || gamesManager.busy) return 'Try again when idle'
    return ''
  }

  #recover(layer) {
    const { menu, profiles, library } = this.host
    if (menu.storage.values.pendingExchange === undefined || this.#recoveryReason() ||
        !profiles.available(layer)) return
    const installing = menu.storage.values.pendingExchange?.format === 2
    try {
      if (layer.key === 'updates') {
        const review = installing ? reviewPublication : reviewExchange
        const recovery = review(library, profiles.catalog)
        menu.show('updateReview', { recovery, action: 'updRestore-' + ++this.#serial })
        return
      }
      const complete = installing ? finishPublication : restoreExchange
      const restored = complete(layer.recovery, library, profiles.catalog, () =>
        this.allowed() && !this.#recoveryReason() && profiles.available(layer) && layer.focus === layer.action)
      menu.back()
      if (restored) this.host.toast(installing ? 'Installation finished.' :
        'Previous version kept. Both folders are preserved.')
    } catch {
      if (menu.layer === layer && layer.key === 'updateReview') menu.back()
      menu.problem('Recovery paused', installing ?
        'Keep the installation folder, hidden files and settings. Check the original files and receipts before trying again.' :
        'Keep both folders and your settings. Check the original files, update records and channel helper before trying again.')
    }
  }

  launch() {
    const { menu, smoke } = this.host
    // Boot has no desktop notice service. Leave hardware sessions, the
    // development welcome screen and disposable previews alone.
    this.#launch = !!menu.notices && !smoke && !menu.mac && !menu.home.profilePreview
    this.sync()
  }

  #invite() {
    if (!this.#launch) return
    const { menu, live } = this.host
    const software = this.software
    if (menu.layer || live || menu.suspended || menu.phase !== 'home' ||
        menu.storage.values.pendingExchange !== undefined || !software.shouldAsk()) {
      this.#launch = false
      return
    }
    if (!this.allowed() || menu.changing || !this.host.window.isFocused()) return
    this.#launch = false
    if (!software.deferChecks()) return
    const request = menu.desktopBlocked ? undefined : software.review(true)
    menu.show('packageChecks', { request, action: 'updEnable-' + ++this.#serial })
    menu.point('back')
  }

  #answer(layer, key) {
    const { menu, window } = this.host
    const software = this.software
    if (key !== layer.action && key !== 'updDecline') return
    if (!window.isFocused() || menu.changing || menu.storage.values.pendingExchange !== undefined) return
    const enable = key === layer.action
    if (enable && layer.request && (menu.desktopBlocked || window.isFullScreen())) return
    menu.back()
    if (enable && layer.request) {
      // Only the exact sources listed on this screen, with the same
      // identity, login and desktop focus as a manual source review.
      const result = software.approve(layer.request)
      if (software.automatic) this.host.toast('Game and controller checks are on')
      else this.unavailable()
      result.catch(this.host.fail)
      return
    }
    software.cancel()
    if (!software.chooseChecks(enable)) return this.unavailable()
    menu.problem('Game and controller checks', enable ?
      this.#pendingReview() :
      'These checks are off. We won’t ask again. To turn them on, go to Settings → Updates → Review updates → Game and controller checks.')
  }

  #pendingReview() {
    const helper = this.host.library.channels ? '' : 'Restart normally with the channel helper to verify where updates come from. '
    return 'Daily checks are on. No sources are approved yet. ' + helper +
      'In a window, go to Settings → Updates → Review updates → Review sources.'
  }

  sync() {
    const { menu, library, profiles: manager } = this.host
    const pending = menu.storage.values.pendingExchange
    if (this.interruption !== pending && !this.host.live) {
      this.interruption = pending
      const keep = menu.home.game?.id
      manager.refresh()
      library.refresh()
      menu.realign(keep)
    }
    menu.recoveryReason = pending === undefined ? undefined : this.#recoveryReason()
    const { games, profiles } = menu.home
    const catalogs = this.#catalogs()
    const changed = this.games !== games || this.profiles !== profiles || this.catalogs.length !== catalogs.length ||
      catalogs.some((shop, index) => this.catalogs[index] !== shop)
    const software = this.software
    if (this.#loginJob && (changed || !this.#reviewingLogin(this.#loginJob.layer))) this.#cancelLogin()
    if (changed) {
      this.games = games
      this.profiles = profiles
      this.catalogs = catalogs
      software.refresh()
    }
    this.#invite()
    if (menu.layer?.key === 'packageChecks') {
      // Invalidate a pre-reviewed Yes on any change. A controller can
      // save a preference, but never authorize a repository or start I/O.
      const layer = menu.layer
      if (layer.request && (changed || menu.desktopBlocked || !this.allowed() ||
          !this.host.window.isFocused() || this.host.window.isFullScreen() || pending !== undefined)) {
        software.cancel()
        delete layer.request
        layer.action = 'updEnable-' + ++this.#serial
        menu.point('back')
      }
    } else if (menu.layer?.key === 'updateReview') {
      if (changed || menu.desktopBlocked || !this.allowed() || (menu.layer.recovery && menu.recoveryReason !== '')) {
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
    if (['updates', 'updateItem'].includes(layer?.key)) menu.restoreFocus()
  }

  daily() {
    if (!this.host.menu.layer && this.allowed()) return this.software.daily()
  }

  action(key) {
    const { menu } = this.host
    const { layer } = menu
    if (!this.allowed() || layer?.focus !== key || !menu.items.some(row => row.key === key)) return
    const software = this.software
    if (layer.key === 'packageChecks') return this.#answer(layer, key)
    if (layer.key === 'updateReview') {
      if (menu.desktopBlocked || key !== layer.action) return
      if (layer.recovery) return this.#recover(layer)
      const request = layer.request
      menu.back()
      // Keep the desktop event loop available for Stop while reading.
      const result = software.approve(request)
      if (software.busy) menu.point('updStop')
      // A transport can fail synchronously after consent is already saved.
      else if (!request.automatic || !software.automatic) this.unavailable()
      result.catch(this.host.fail)
      return
    }
    const listing = layer.key === 'updates'
    if (!listing && layer.key !== 'updateItem') return
    if (listing && key === 'updRecover') return this.#recover(layer)
    if (key === 'updStop') return software.stop()
    if (listing && key === 'updLogin') return this.#configureLogin(layer)
    if (listing && key.startsWith('updItem-')) {
      const item = software.items[Number(key.slice(8))]
      if (item) menu.show('updateItem', { item })
      return
    }
    if (listing && key === 'updIssues') return menu.problem('Managed Locally', software.issues.join('\n'))
    if (listing && key === 'updHelp') {
      return menu.problem('Local installations', 'A shared game or controller can declare a public GitHub repository. ' +
        'Manage local checkouts separately. Built-in controllers update with TeleOS.' +
        (menu.notices ? ' See System → TeleOS updates for console availability.' : ''))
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
    const daily = listing && (key === 'updDaily' || (key === 'updSources' && software.needsReview))
    if (this.#loginJob || (key !== 'updCheck' && !daily)) return
    if (key === 'updDaily' && (software.automatic || software.needsReview)) {
      if (!software.disable()) this.unavailable()
      return
    }
    if (daily && !software.canCheck(software.items)) {
      if (!software.chooseChecks(true)) return this.unavailable()
      return menu.problem('Game and controller checks', this.#pendingReview())
    }
    const request = software.review(daily, item)
    if (!request) return this.unavailable()
    menu.show('updateReview', { request, action: 'updAllow-' + ++this.#serial })
  }

  unavailable() {
    this.software.refresh()
    this.host.menu.problem('Updates', 'This source or its settings changed. Refresh the library and review the source again.')
  }
}

module.exports = { UpdateManager }
