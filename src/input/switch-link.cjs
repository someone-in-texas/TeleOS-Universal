'use strict'
const { switchProfile } = require('./switch.cjs')
const { SwitchPackets, lightMask } = require('./switch-output.cjs')
const { effectValid } = require('./motor.cjs')

// One serialized output stream per verified connection. The sink accepts
// or rejects a fixed packet immediately. Only input reports can confirm a
// command. The test sink records bytes in memory without opening a device.
class SwitchLink {
  #packets
  #pro
  #write
  #now
  #player
  #automatic
  #lost
  #status
  #started
  #closed = false
  #retiring = false
  #pending
  #queued
  #seat
  #restoreAt
  #readAt = Infinity
  #readback
  #nextBattery
  #full = false
  #calibration
  #enabled = false
  #revoked = false
  #effect = null
  #expires = Infinity
  #refresh = Infinity

  constructor(input, write, { now = () => performance.now(), player, automatic = () => true, lost, status }) {
    this.#packets = new SwitchPackets(input)
    if (typeof write !== 'function' || typeof player !== 'function') throw new TypeError('Invalid Switch output')
    this.#pro = switchProfile(input).driver === 'switch-pro'
    this.#write = write
    this.#now = now
    this.#player = player
    this.#automatic = automatic
    this.#lost = lost
    this.#status = status
    this.#started = now()
    this.#seat = this.#autoPlayer()
    this.#restoreAt = this.#started + (this.#pro ? 2100 : 750)
    this.#nextBattery = this.#started + (this.#pro ? 10000 : 0)
    this.#calibration = this.#pro ? [[1750, 'factory'], [1900, 'user']] : []
  }

  get pro() { return this.#pro }
  get sleeping() { return this.#pending?.sleep || this.#queued?.sleep || false }
  get connected() { return !this.#closed }

  #autoPlayer() { return this.#automatic() ? this.#player() : 0 }

  identify(player) {
    if (this.#closed || this.#retiring || !lightMask(player) || player !== this.#player()) return false
    this.#start({ player, manual: true, verify: true })
    return true
  }

  #send(bytes) {
    if (this.#closed || !bytes) return false
    try { return this.#write(bytes) === true } catch { return false }
  }

  #finish(message) {
    if (this.#pending?.sleep) {
      // The device stayed connected. Allow a new explicit request.
      this.#retiring = false
      this.#seat = this.#autoPlayer()
      this.#nextBattery = this.#now() + 10000
    }
    this.#pending = undefined
    if (message) this.#readAt = Infinity
    this.#status?.(message)
    const action = this.#queued
    this.#queued = undefined
    if (action) this.#start(action)
  }

  #start(action) {
    const target = action.manual ? this.#player() : this.#autoPlayer()
    if (this.#closed || (!action.sleep && (this.#retiring || target !== action.player))) return
    if (this.#pending || (!action.sleep && this.#pro && this.#now() - this.#started < 1600)) {
      if (!this.sleeping) this.#queued = this.#pending?.player === action.player && !action.sleep ? undefined : action
      return
    }
    this.#readAt = Infinity
    this.#readback = undefined
    this.#pending = { ...action, until: this.#now() + 3000 }
    this.#status?.(action.sleep ? 'Disconnecting…' : 'Setting player light…')
    const packet = action.sleep ? this.#packets.sleep() : this.#packets.lights(action.player)
    if (!this.#send(packet) && !action.sleep) this.#finish('Unable to set the light.')
    else if (this.#pro && !action.sleep && action.verify) this.#readAt = this.#now() + 450
  }

  sleep() {
    if (this.#closed || this.#retiring) return
    this.rumble(null)
    this.#retiring = true
    this.#restoreAt = this.#readAt = Infinity
    this.#queued = this.#readback = undefined
    this.#start({ sleep: true })
  }

  #restore() {
    const player = this.#autoPlayer()
    if (!lightMask(player) || this.sleeping) return
    this.#start({ player, verify: true })
  }

  #check(now, player) {
    if (this.#pending || this.#readback || this.#effect || this.sleeping) return
    if (this.#pro && now - this.#started < 1600) return
    this.#readAt = Infinity
    this.#nextBattery = now + 10000
    if (this.#pro && lightMask(player)) this.#readback = { player, until: now + 1000 }
    if (!this.#send(this.#packets.status())) this.#readback = undefined
  }

  observe(sample, full = false) {
    if (this.#closed) return
    if (sample.frame) {
      this.#full = full
      return
    }
    const { command, accepted, lights } = sample
    if (this.#pending && command === (this.#pending.sleep ? 0x06 : 0x30)) {
      if (!accepted) this.#finish('Controller declined the command.')
      else if (!this.#pending.sleep) this.#finish()
      // An ACK to sleep does not establish disconnection.
      return
    }
    if (!this.#pro || this.#retiring) return
    if (command === 0x48 && !accepted) this.#revoke()
    if (command === 0x30 && accepted) this.#readAt = this.#now() + 450
    if (lights === undefined || !this.#readback) return
    const { player, until } = this.#readback
    this.#readback = undefined
    if (this.#now() < until && player === this.#autoPlayer() && lights !== lightMask(player)) {
      this.#start({ player, verify: false })
    }
  }

  #revoke() {
    if (this.#revoked) return
    this.#revoked = true
    if (this.#effect) this.#send(this.#packets.rumble(null))
    this.#effect = null
    this.#refresh = this.#expires = Infinity
    this.#lost?.()
  }

  #motors(now) {
    const ok = this.#send(this.#packets.rumble(this.#effect))
    if (!ok) this.#revoke()
    this.#refresh = this.#effect ? now + 25 : Infinity
    return ok
  }

  rumble(effect) {
    if (this.#closed || !this.#pro || this.#revoked || this.#retiring) return false
    if (effect !== null && (!effectValid(effect) || effect.startDelay)) return false
    if (effect && (!effect.duration || !(effect.strongMagnitude || effect.weakMagnitude))) effect = null
    if (!effect && !this.#effect) return true
    if (effect && !this.#enabled) {
      if (!this.#send(this.#packets.enable())) {
        this.#revoke()
        return false
      }
      this.#enabled = true
    }
    this.#effect = effect && { ...effect }
    const now = this.#now()
    this.#expires = effect ? now + effect.duration : Infinity
    if (effect && this.#refresh !== Infinity && now < this.#refresh) return true
    return this.#motors(now)
  }

  tick() {
    if (this.#closed) return
    const now = this.#now()
    const age = now - this.#started
    if (this.#pending && now >= this.#pending.until) {
      this.#finish(this.#pending.sleep ? 'Still connected.' : 'Light sent without confirmation.')
    }
    if (this.#retiring) return
    if (now >= this.#expires) this.rumble(null)
    else if (now >= this.#refresh) this.#motors(now)
    const player = this.#autoPlayer()
    if (player !== this.#seat) {
      this.#seat = player
      this.#readback = this.#queued = undefined
      this.#readAt = Infinity
      this.#restoreAt = now
    }
    if (this.#queued && !this.#pending && age >= 1600) {
      const queued = this.#queued
      this.#queued = undefined
      this.#start(queued)
    }
    while (this.#calibration.length && age >= this.#calibration[0][0]) {
      const [, name] = this.#calibration.shift()
      if (!this.#effect) this.#send(this.#packets.calibration(name))
    }
    if (now >= this.#restoreAt) {
      this.#restoreAt = Infinity
      this.#restore()
    }
    if (this.#readback && now >= this.#readback.until) this.#readback = undefined
    if (now >= this.#readAt && lightMask(player)) this.#check(now, player)
    else if (now >= this.#nextBattery) {
      if (!this.#full || (this.#pro && lightMask(player))) this.#check(now, player)
      else this.#nextBattery = now + 10000
    }
  }

  close() {
    if (this.#closed) return
    this.rumble(null)
    this.#closed = true
    this.#readback = this.#queued = this.#pending = undefined
  }
}

module.exports = { SwitchLink }
