'use strict'
const { SoftwareUpdates } = require('../updates/software.cjs')
const { version } = require('../../package.json')

class UpdateManager {
  #serial = 0

  constructor(host, repository, copy) {
    this.host = host
    this.copy = copy
    const { menu, library } = host
    this.games = menu.home.games
    this.profiles = menu.home.profiles
    this.software = menu.software = new SoftwareUpdates(library, {
      version, repository, allowed: () => this.allowed(), changed: () => host.present()
    })
  }

  allowed() {
    const { menu, active, ready, ending, log, sheetOpen, transitioning, window } = this.host
    return ready && active && !ending && !log && !sheetOpen && !transitioning && menu.phase === 'home' &&
      !window.isDestroyed() && !window.isMinimized()
  }

  sync() {
    const { menu } = this.host
    const { games, profiles } = menu.home
    const changed = this.games !== games || this.profiles !== profiles
    const software = this.software
    if (changed) {
      this.games = games
      this.profiles = profiles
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
