'use strict'
const { switchProfile, blocks } = require('./switch.cjs')
const { effectValid } = require('./motor.cjs')

// One advertised value per Pro amplitude code. Both motor bands share
// these three logarithmic ranges. Only code zero turns a band off.
const levels = Object.freeze(Array.from({ length: 100 }, (_, n) => {
  if (!n) return 0
  if (n < 16) return .1125 * 2 ** ((n - 15) / 4)
  if (n < 32) return 2 ** (n / 16) / 17
  if (n < 99) return 2 ** (n / 32) / 8.7
  return 1
}))

function amplitude(value) {
  if (!value) return 0
  const upper = levels.findIndex(n => n >= value)
  const lower = Math.max(1, upper - 1)
  return value - levels[lower] < levels[upper] - value ? lower : upper
}

function lightMask(player) {
  if (Number.isInteger(player) && player >= 1 && player <= 4) return (1 << player) - 1
}

// This is a packet encoder. There is no arbitrary subcommand API, mutable
// calibration address, flash writer or built-in device transport.
class SwitchPackets {
  #counter = 0
  #pro

  constructor(input) {
    const profile = switchProfile(input)
    if (!profile) throw new TypeError('Unverified controller')
    this.#pro = profile.driver === 'switch-pro'
  }

  #packet(command, motors = [0, 1, 64, 64]) {
    const bytes = Buffer.alloc(49)
    bytes[0] = command ? 1 : 0x10
    bytes[1] = this.#counter
    this.#counter = (this.#counter + 1) & 15
    bytes.set(motors, 2)
    bytes.set(motors, 6)
    if (command) bytes.set(command, 10)
    return bytes
  }

  lights(player) {
    const mask = lightMask(player)
    if (mask) return this.#packet([0x30, mask])
  }

  status() { return this.#packet([0x31]) }
  sleep() { return this.#packet([0x06, 0]) }

  calibration(name) {
    if (this.#pro && (name === 'factory' || name === 'user')) return this.#packet([0x10, ...blocks[name]])
  }

  enable() {
    if (this.#pro) return this.#packet([0x48, 1])
  }

  rumble(effect) {
    if (!this.#pro || (effect !== null && !effectValid(effect))) return
    const low = amplitude(effect?.strongMagnitude)
    const high = amplitude(effect?.weakMagnitude)
    return this.#packet(null, [0, 1 | high << 1, 64 | (low & 1) << 7, 64 + (low >> 1)])
  }
}

module.exports = { SwitchPackets, levels, lightMask }
