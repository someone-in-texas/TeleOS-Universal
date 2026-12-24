'use strict'
const { switchProfile, blocks } = require('./switch.cjs')
const { effectValid } = require('./motor.cjs')

// Rounded binary64 values of 2 ** (i / 32), for i = 0 through 31.
// Fractional powers differ by a last bit between JS engines. That bit
// can change which of two adjacent amplitudes a game requests. Match
// SwitchPad.rumbleMagnitudes and scale only by exact powers of two.
const fractions = [
  1, 1.0218971486541166, 1.0442737824274138, 1.0671404006768237,
  1.0905077326652577, 1.1143867425958924, 1.1387886347566916, 1.1637248587775775,
  1.189207115002721, 1.215247359980469, 1.241857812073484, 1.2690509571917332,
  1.2968395546510096, 1.3252366431597413, 1.3542555469368927, 1.383909881963832,
  1.4142135623730951, 1.4451808069770467, 1.4768261459394993, 1.5091644275934228,
  1.5422108254079407, 1.5759808451078865, 1.6104903319492543, 1.645755478153965,
  1.681792830507429, 1.718619298122478, 1.7562521603732995, 1.7947090750031072,
  1.8340080864093424, 1.8741676341103, 1.9152065613971474, 1.9571441241754002
]

function exp2(value) {
  const whole = Math.floor(value)
  return 2 ** whole * fractions[(value - whole) * 32]
}

// One advertised value per Pro amplitude code. Both motor bands share
// these three logarithmic ranges. Only code zero turns a band off.
const levels = Object.freeze(Array.from({ length: 100 }, (_, n) => {
  if (!n) return 0
  if (n < 16) return .1125 * exp2((n - 15) / 4)
  if (n < 32) return exp2(n / 16) / 17
  if (n < 99) return exp2(n / 32) / 8.7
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
