'use strict'
const { allowOnce } = require('../runtime/package.cjs')

// Hold the exact verified snapshot outside the menu. A previous launch,
// a controller or a stale click must never approve a new connection.
class GameAccess {
  #pending
  #serial = 0

  constructor(host) { this.host = host }

  ask(cartridge, fragment) {
    const { menu, live } = this.host
    const { id, version } = cartridge.metadata
    const action = 'connectOnce-' + ++this.#serial
    const offline = 'startOffline-' + this.#serial
    menu.show('gameAccess', { gameID: id, version, action, offline })
    this.#pending = { layer: menu.layer, action, offline, cartridge, fragment, live,
      revision: menu.contextGame }
    this.host.present('select')
  }

  sync() {
    const { menu, live, active, ending, transitioning, sheetOpen, log } = this.host
    const pending = this.#pending
    if (pending && active && !ending && !transitioning && !sheetOpen && !log &&
        menu.phase === 'home' && pending.layer === menu.layer && pending.revision &&
        pending.revision === menu.contextGame && pending.live === live &&
        (!live || (menu.suspendedID === live.revision.id && !live.game.closing)) &&
        pending.cartridge.metadata.id === menu.layer.gameID &&
        pending.action === menu.layer.action && pending.offline === menu.layer.offline) return
    this.#pending = undefined
    if (menu.layer?.key === 'gameAccess') menu.back()
  }

  async choose(key) {
    this.sync()
    const request = this.#pending
    const { menu } = this.host
    if (!request || request.layer.focus !== key) return this.host.present()
    const { action, offline, cartridge, fragment, live } = request
    if (key !== offline && (key !== action || menu.desktopBlocked)) return this.host.present()
    this.#pending = undefined
    const decision = { cartridge, permission: key === action ? allowOnce(cartridge) : undefined }
    // Retire the suspended game only after both decisions. Cancel, focus
    // loss and stale input keep its document intact.
    if (live) {
      await this.host.stop()
      if (this.host.live || menu.layer) return
    } else menu.back()
    return this.host.play(fragment, cartridge.metadata.id, cartridge, decision)
  }
}

module.exports = { GameAccess }
