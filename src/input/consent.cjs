'use strict'
const { centered } = require('./frames.cjs')
const { down } = require('./reports.cjs')

function isolatedConfirm(player) {
  if (!player || player.gate.waiting) return false
  const { state } = player.gate
  const button = player.switchLayout ? 1 : 0
  if (!down(state.buttons[button])) return false
  const buttons = [...state.buttons]
  buttons[button] = 0
  return centered({ ...state, buttons })
}

// One prompt belongs to one connection, even if the replacement has the
// same OS identity and receives the same seat. No prompt survives a drop,
// a context change or a failed check of the original authorization.
class ControllerConsent {
  #hub
  #owner
  #check
  #armedAt = Infinity
  #phase = 'waiting'
  #install = false
  #detail = null
  #count
  #index

  constructor(hub, index, token, validate, pages) {
    const owner = hub.players[index]
    if (hub.consent || !hub.active || hub.playing || !hub.usingPad || owner?.token !== token ||
        typeof validate !== 'function' ||
        !isolatedConfirm(owner) || !Number.isInteger(pages) || pages < 0 || pages > 128 ||
        validate() !== true) throw new Error('Review this selection again')
    this.#hub = hub
    this.#index = index
    this.#owner = owner
    this.#check = validate
    this.#count = pages
  }

  get player() { return this.#index }
  get phase() { return this.#phase }
  get install() { return this.#install }
  get detail() { return this.#detail }

  valid() {
    const hub = this.#hub
    if (hub.consent !== this || !hub.active || hub.playing || !hub.usingPad ||
        hub.players[this.player] !== this.#owner) return false
    try { return this.#check() === true } catch { return false }
  }

  // A source review fetches its verified details after the isolated
  // initiating press. A loading frame must never arm confirmation.
  setPages(count) {
    if (this.#phase !== 'waiting' || this.#armedAt !== Infinity || this.#count ||
        !Number.isInteger(count) || count < 1 || count > 128 || !this.valid()) {
      throw new Error('Review the source again')
    }
    this.#count = count
  }

  presented() {
    if (this.#phase !== 'waiting' || this.#armedAt !== Infinity) return
    this.#armedAt = this.#hub.now() + 220
  }

  tick() {
    if (!this.valid()) return this.cancel()
    if (this.#phase !== 'waiting' || this.#hub.now() < this.#armedAt) return
    this.#hub.release()
    this.#phase = 'armed'
  }

  input(action, index, player) {
    if (action === 'back' || action === 'home' || !this.valid()) return this.cancel()
    if (this.#phase !== 'armed' || index !== this.player || player !== this.#owner) return
    if (action === 'details' && this.#count) {
      this.#install = false
      this.#detail = this.#detail === null ? 0 : null
      this.#hub.release()
    } else if (this.#detail !== null) {
      if (['left', 'up', 'previous'].includes(action)) this.#detail = Math.max(0, this.#detail - 1)
      if (['right', 'down', 'next'].includes(action)) this.#detail = Math.min(this.#count - 1, this.#detail + 1)
    } else if (action === 'left' || action === 'right') {
      if (this.#install === (action === 'right')) return
      this.#install = action === 'right'
      this.#hub.release()
    } else if (action === 'select' && isolatedConfirm(player)) {
      if (!this.#install) return this.cancel()
      this.#phase = 'checking'
      this.#hub.release()
    }
  }

  // Recheck after all asynchronous preparation, immediately before a
  // single synchronous activation. This object cannot install by itself.
  consume() {
    if (this.#phase !== 'checking' || !this.valid()) {
      this.cancel()
      return false
    }
    this.#finish('consumed')
    return true
  }

  cancel() { this.#finish('canceled') }

  #finish(phase) {
    if (this.#hub.consent !== this) return
    this.#phase = phase
    this.#install = false
    this.#hub.consent = null
    this.#hub.release()
  }
}

module.exports = { ControllerConsent }
