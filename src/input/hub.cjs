'use strict'
const { randomUUID } = require('node:crypto')
const { InputGate, NavigationPriority, beganInput } = require('./gate.cjs')
const { Motor, menuEffect } = require('./motor.cjs')
const { Seats } = require('./seats.cjs')
const { ControllerConsent } = require('./consent.cjs')
const { powerDown } = require('./shutdown.cjs')
const { switchProfile, outputProfile } = require('./switch.cjs')
const { SwitchLink } = require('./switch-link.cjs')

function playState(playing, panel) {
  if (playing) return 'playing'
  return panel === 'loading' || panel === 'stopping' ? panel : 'home'
}

class ControllerHub {
  #selecting
  #shutdown
  #pendingHint

  constructor(callbacks = {}, now = () => performance.now()) {
    this.callbacks = callbacks
    this.now = now
    this.seats = new Seats()
    this.devices = new Map()
    this.priority = new NavigationPriority()
    this.hints = new Map()
    this.active = false
    this.playing = false
    this.count = 4
    this.panel = null
  }

  get players() {
    return this.seats.slots.map(token => this.devices.get(token) || null)
  }

  describe() {
    return this.players.map(player => player && ({
      name: switchProfile(player.wireless)?.name || player.id,
      switchLayout: player.switchLayout, rumble: !!player.motor, power: player.power,
      ...(player.link ? { light: player.light, sleep: player.sleep, status: player.status || 'Bluetooth',
        sleeping: player.link.sleeping } : {})
    }))
  }

  frames() {
    return this.players.map(player => player && ({ ...player.gate.state, id: player.id,
      switchLayout: player.switchLayout, wireless: player.wireless, rumble: player.motor?.device }))
  }

  connect({ token, key, switchLayout, rumble, profile, fallback, wireless, write }) {
    const index = this.seats.add(token, key)
    const source = switchProfile(wireless)
    const player = { token, gate: new InputGate(), switchLayout: profile?.switchLayout ?? switchLayout,
      map: profile?.map, motor: null, wireless, lastPulse: -Infinity,
      proFeedback: fallback === 'teleos.switch-pro' || source?.driver === 'switch-pro',
      id: profile?.gamepadID ?? (switchLayout ? 'Switch Layout Controller' : 'Game Controller') }
    this.devices.set(token, player)
    if (outputProfile(wireless) && typeof write === 'function') {
      player.light = 'light-' + randomUUID()
      player.sleep = 'sleep-' + randomUUID()
      const link = player.link = new SwitchLink(wireless, write, {
        now: this.now,
        player: () => this.active && !this.#shutdown ? this.seats.slots.indexOf(token) + 1 : 0,
        automatic: () => this.lights,
        status: text => {
          if (this.devices.get(token) !== player || this.#shutdown) return
          player.status = text
          const seat = this.seats.slots.indexOf(token)
          if (seat >= 0) this.callbacks.changed?.('status', seat)
        },
        lost: () => {
          player.motor?.stop()
          player.motor = null
          if (this.devices.get(token) !== player) return
          this.callbacks.changed?.('motor', this.seats.slots.indexOf(token))
          this.publish()
        }
      })
      if (link.pro) player.motor = new Motor(effect => link.rumble(effect), wireless)
    } else if (!wireless && rumble && this.callbacks.output) {
      player.motor = new Motor((...values) => this.callbacks.output(token, ...values))
    }
    this.callbacks.changed?.('add', index)
    this.publish()
  }

  disconnect(token) {
    const player = this.devices.get(token)
    if (!player) return
    player.motor?.stop()
    player.link?.close()
    this.devices.delete(token)
    // Publish a real gap even if an identical waiting device fills it.
    const previous = this.seats.slots.indexOf(token)
    if (this.consent?.player === previous) this.consent.cancel()
    if (previous >= 0) {
      // A replacement in this seat cannot use its predecessor's shortcut.
      if (this.hintSeat === previous) this.clearHint()
      this.publish()
    }
    const index = this.seats.remove(token)
    const promoted = this.players[index]
    if (promoted?.latest) promoted.gate.accept(promoted.latest, promoted.switchLayout, this.now())
    this.callbacks.changed?.('drop', index)
    this.publish()
  }

  event(event) {
    const { kind, token } = event
    if (kind === 'add') return this.connect(event)
    if (kind === 'drop') return this.disconnect(token)
    const player = this.devices.get(token)
    if (!player) return
    const index = this.seats.slots.indexOf(token)
    if (kind === 'power') {
      player.power = Number.isInteger(event.bars) && event.bars >= 0 && event.bars <= 4 && player.wireless ?
        { status: event.status, bars: event.bars } : { status: event.status, percent: event.percent }
      if (index >= 0) this.callbacks.changed?.('power', index)
    } else if (kind === 'state') {
      player.link?.observe(event, event.full)
      player.latest = player.map ? player.map(event.frame) : event.frame
      if (index >= 0) this.accept(index, player, player.latest)
    } else if (kind === 'reply') {
      player.link?.observe(event.sample)
    }
  }

  move(from, to) {
    if (this.consent || !this.active || this.playing || this.panel !== 'order' || !this.seats.move(from, to)) return false
    this.release()
    return true
  }

  context({ active, playing, count, panel, usingPad, haptics, lights = true, allowHandoff = true }) {
    if (this.#shutdown) return
    // Like Mac, reset navigation priority on play state changes. Opening
    // a panel, moving controllers or refilling a seat stays within Home.
    const state = playState(playing, panel)
    const stateChanged = state !== playState(this.playing, this.panel)
    if (stateChanged) this.priority = new NavigationPriority()
    const transition = this.active !== active || this.playing !== playing || this.panel !== panel
    if (transition || !usingPad) this.consent?.cancel()
    const first = Math.min(this.count, count)
    const limitChanged = count !== this.count
    if (this.haptics && !haptics && !this.playing) this.stop()
    // A different player may still be following the visible Home hint.
    // Opening a panel must stop held inputs without restarting its timer.
    const keepHint = allowHandoff && usingPad && this.active && active &&
      state === 'home' && !stateChanged && !limitChanged
    Object.assign(this, { active, playing, count, panel, usingPad, haptics, lights })
    if (transition || limitChanged) this.release(transition ? 0 : first, { keepHint })
  }

  stop(first = 0) {
    for (const player of this.players.slice(first)) player?.motor?.stop()
  }

  // A controller action names one live connection in one current seat.
  // An alias, a personal profile or the same seat after hotplug is insufficient.
  control(index, key) {
    if (this.#shutdown || this.consent || !this.active || this.playing || this.panel !== 'player' ||
        !Number.isInteger(index) || index < 0 || index > 3) return false
    const player = this.players[index]
    if (!player?.link?.connected || player.link.sleeping) return false
    if (key === player.light) return player.link.identify(index + 1)
    if (key !== player.sleep) return false
    player.motor?.stop()
    player.link.sleep()
    return true
  }

  powerDown() {
    if (this.#shutdown) return this.#shutdown
    this.active = this.playing = false
    this.consent?.cancel()
    this.#shutdown = powerDown(this.devices, token => {
      const link = this.devices.get(token)?.link
      const controls = this.callbacks.power?.(token)
      return link ? { sleep: () => link.sleep(), disconnect: controls?.disconnect } : controls
    })
    this.release()
    return this.#shutdown
  }

  release(first = 0, { keepHint = false } = {}) {
    if (!keepHint) this.clearHint({ reset: true })
    for (const player of this.players.slice(first)) {
      player?.gate.suppress()
      player?.motor?.stop()
    }
    this.publish()
  }

  publish() { this.callbacks.frames?.(this.frames()) }

  desktop(motion) {
    this.consent?.cancel()
    this.usingPad = false
    if (this.playing) return
    this.priority.desktop(this.now(), motion)
    for (const player of this.devices.values()) player.gate.cancel()
    this.clearHint()
  }

  hint(index) {
    const now = this.now()
    if (now - (this.hints.get(index) ?? -Infinity) < 7000) return
    // Accept Home immediately. If the overlay had to load first, keep
    // the shortcut available for the whole time the player sees it.
    const begin = time => {
      this.hints.set(index, time)
      this.hintUntil = time + 4000
    }
    this.hintSeat = index
    begin(now)
    const shown = () => {
      if (this.#pendingHint !== shown) return false
      this.#pendingHint = undefined
      begin(this.now())
      return true
    }
    this.#pendingHint = shown
    this.callbacks.hint?.(index, shown)
  }

  clearHint({ reset = false } = {}) {
    this.#pendingHint = undefined
    // Navigation dismisses a live prompt. After it fades, leave the
    // per-seat cooldown intact until a session or input reset.
    if (reset || this.now() < this.hintUntil) this.hints.clear()
    if (this.hintSeat === undefined) return
    this.hintSeat = undefined
    this.callbacks.hint?.(null)
  }

  accept(index, player, state) {
    const { gate } = player
    const prior = gate.state
    const now = this.now()
    const action = gate.accept(state, player.switchLayout, now)
    if (!this.active) {
      gate.suppress()
      return
    }
    if (action && (!this.playing || action === 'capture' || action === 'home')) {
      this.route(action, index, player)
    } else if (this.playing && index >= this.count && beganInput(gate.state, prior)) this.hint(index)
    this.publish()
  }

  route(action, index, player) {
    if (this.consent) return this.consent.input(action, index, player)
    const now = this.now()
    if (action === 'capture') return this.callbacks.action?.(action, index, player.token)
    if (this.panel === 'power' || (this.panel === 'test' && action !== 'home')) return
    const hasFirst = this.seats.slots[0] !== null
    const promoting = action === 'details' && this.panel === 'order'
    if (!this.playing && !this.priority.accept(index, now, hasFirst, promoting)) {
      player.gate.cancel()
      if (index && hasFirst && this.usingPad) this.hint(index)
      return
    }
    this.usingPad = true
    const jump = action === 'home' && this.hintSeat === index && now < this.hintUntil
    if (jump || (!this.playing && this.hintSeat === index)) this.clearHint()
    this.#selecting = action === 'select' ? player : undefined
    try { this.callbacks.action?.(jump ? 'order' : action, index, player.token) }
    finally { this.#selecting = undefined }
  }

  beginConsent(index, token, validate, pages = 0) {
    if (!this.#selecting || this.players[index] !== this.#selecting) throw new Error('Press confirm again')
    this.#selecting = undefined
    this.consent = new ControllerConsent(this, index, token, validate, pages)
    this.release()
    return this.consent
  }

  tick() {
    for (const { link } of this.devices.values()) link?.tick()
    if (this.consent) return this.consent.tick()
    if (!this.active || this.playing || this.panel === 'test' || this.panel === 'power') return
    this.players.forEach((player, index) => {
      const action = player?.gate.tick(this.now())
      if (action) this.route(action, index, player)
    })
  }

  pulse(index, token, cue) {
    const player = this.players[index]
    const now = this.now()
    if (!this.active || this.playing || !this.haptics || !player?.motor || player.link?.sleeping || player.token !== token ||
      now - player.lastPulse < 75) return
    player.lastPulse = now
    player.motor.play(menuEffect(cue, player.proFeedback))
  }

  rumble({ index, id, effect }) {
    const motor = this.players[index]?.motor
    if (!this.active || !this.playing || index >= this.count || !motor || motor.device.id !== id) {
      return Promise.resolve(false)
    }
    return motor.play(effect)
  }

  clear() {
    this.consent?.cancel()
    this.active = false
    this.stop()
    for (const { link } of this.devices.values()) link?.close()
    this.clearHint({ reset: true })
    this.seats = new Seats()
    this.devices.clear()
    this.publish()
  }
}

module.exports = { ControllerHub }
