'use strict'
const { PairedControllers } = require('../input/paired.cjs')

// SDL still owns ordinary controller arrivals while the OS owns pairing.
// A wake search observes those arrivals without operating a radio.
function waiting(signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve()
    signal.addEventListener('abort', resolve, { once: true })
  })
}

class Wireless extends PairedControllers {
  constructor(host, adapter, clock) {
    super(adapter, () => host.run(() => host.present()), clock)
    this.host = host
  }

  syncDesktop() {
    const { ready, active, ending, log, sheetOpen, transitioning, window, menu } = this.host
    const allowed = ready && active && !ending && !log && !sheetOpen && !transitioning &&
      !menu.desktopBlocked && menu.phase === 'home' && !window.isDestroyed() &&
      !window.isFullScreen() && !window.isMinimized()
    const layer = menu.layer
    const relevant = layer?.key !== 'settings' || menu.settingsPane === 'controllers'
    this.sync(allowed && relevant ? layer : undefined)
    if (layer?.key === 'paired' && !menu.items.some(item => item.key === layer.focus)) {
      // Never land on a different controller when a device disappears.
      const fallback = menu.items.find(row => ['refreshPairs', 'bluetooth', 'back'].includes(row.key))
      if (fallback) menu.point(fallback.key)
    }
    return allowed
  }

  action(key) {
    if (!this.syncDesktop()) return
    if (key === 'bluetooth') {
      if (!this.host.menu.items.some(item => item.key === key)) return
      if (this.scanning) this.discover().catch(this.host.fail)
      return this.openSettings().catch(this.host.fail)
    }
    if (key === 'search' || key === 'join') {
      if (key === 'join') this.host.menu.point('search')
      return this.discover(key === 'join').catch(this.host.fail)
    }
    if (key === 'refreshPairs' || key.startsWith('pair-')) {
      return this.refresh(key === 'refreshPairs' ? undefined : key).catch(this.host.fail)
    }
  }
}

module.exports = { waiting, Wireless }
