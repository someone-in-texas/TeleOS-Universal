'use strict'
// Bluetooth protocol shared by the two reviewed Switch profiles. See
// CartridgeKit/Gamepad.swift, PadBattery.swift and SwitchPad.swift at
// the pinned TeleOS for Mac revision. These routines perform no device I/O.
const { createHash } = require('node:crypto')
const { Profiles } = require('./profiles.cjs')
const { hat, stick } = require('./reports.cjs')

const layoutHash = '421dbc392ea406cd864c602acb17e9e5fb24e2d764b61ae80a4f0c60b6252ac8'
const verified = new WeakMap()
const passive = new WeakSet()
const factory = Object.freeze([0x3d, 0x60, 0, 0, 18])
const user = Object.freeze([0x10, 0x80, 0, 0, 22])
const blocks = Object.freeze({ factory, user })

function openSwitch(profiles, device, descriptor) {
  if (!(profiles instanceof Profiles) || !(descriptor instanceof Uint8Array) || descriptor.byteLength !== 170 ||
      device?.transport !== 'Bluetooth' || device.usage !== 'gamepad' ||
      createHash('sha256').update(descriptor).digest('hex') !== layoutHash) return
  const profile = profiles.entries.find(item => item.bundled && ['horipad', 'switch-pro'].includes(item.driver) &&
    item.device.vendorID === device.vendorID && item.device.productID === device.productID &&
    item.device.product === device.product)
  if (!profile) return
  // Do not retain the device object, address, serial or descriptor.
  const input = Object.freeze(new SwitchInput())
  verified.set(input, profile)
  return input
}

function switchProfile(input) { return verified.get(input) }

// The SDL reader checks a fixed product and layout. Its Bluetooth bus
// classification also covers LE. Never give this connection an output path.
function listenSwitch(profiles, profile, descriptor) {
  if (!(profiles instanceof Profiles) || !profiles.entries.includes(profile)) return
  const input = openSwitch(profiles, profile.device, descriptor)
  if (switchProfile(input) !== profile) return
  passive.add(input)
  return input
}

function outputProfile(input) {
  if (!passive.has(input)) return switchProfile(input)
}

function simple(bytes) {
  const bits = bytes[1] | bytes[2] << 8
  const buttons = Array.from({ length: 12 }, (_, index) => (bits >> index) & 1)
  hat(buttons, bytes[3] & 15)
  const axes = [4, 6, 8, 10].map(i => {
    const sample = bytes[i] | bytes[i + 1] << 8
    return stick(Math.fround(Math.fround(sample / 32767.5) - 1))
  })
  return { axes, buttons, home: !!(bits & 0x1000), capture: !!(bits & 0x2000) }
}

// Packed little-endian 12-bit samples share the middle byte.
function pair(bytes, i) {
  return [bytes[i] | (bytes[i + 1] & 15) << 8, bytes[i + 1] >> 4 | bytes[i + 2] << 4]
}

class Stick {
  center = [2048, 2048]
  below = [1434, 1434]
  above = [1434, 1434]

  apply(bytes, centerIndex, belowIndex, aboveIndex, override) {
    if (this.overridden) return
    const center = pair(bytes, centerIndex)
    const below = pair(bytes, belowIndex)
    const above = pair(bytes, aboveIndex)
    if (center.some(n => n < 1024 || n > 3072) || [...below, ...above].some(n => n < 256 || n > 3072)) return
    Object.assign(this, { center, below, above, overridden: override })
  }

  read(bytes, index) {
    return pair(bytes, index).map((n, i) => {
      const delta = n - this.center[i]
      const range = delta < 0 ? this.below[i] : this.above[i]
      return stick(Math.fround((i ? -delta : delta) / range))
    })
  }
}

function battery(status) {
  const bars = status >> 5
  if (bars > 4) return null
  return Object.freeze({ bars, status: status & 16 ? 3 : bars === 4 ? 4 : 1 })
}

class SwitchInput {
  #left = new Stick()
  #right = new Stick()
  #power = null

  get power() { return this.#power }

  #calibrate(bytes) {
    const matches = block => block.every((value, i) => bytes[15 + i] === value)
    if (matches(factory)) {
      this.#left.apply(bytes, 23, 26, 20, false)
      this.#right.apply(bytes, 29, 32, 35, false)
    } else if (matches(user)) {
      if (bytes[20] === 0xb2 && bytes[21] === 0xa1) this.#left.apply(bytes, 25, 28, 22, true)
      if (bytes[31] === 0xb2 && bytes[32] === 0xa1) this.#right.apply(bytes, 33, 36, 39, true)
    }
  }

  read(bytes) {
    const profile = switchProfile(this)
    if (!profile || !(bytes instanceof Uint8Array)) return
    if (bytes.byteLength === 12 && bytes[0] === 0x3f) return { frame: simple(bytes) }
    if (bytes.byteLength !== 49) return
    if (bytes[0] === 0x21) {
      if (passive.has(this)) return
      const command = bytes[14]
      const accepted = !!(bytes[13] & 128)
      if (accepted) this.#power = battery(bytes[2])
      if (profile.driver === 'switch-pro' && bytes[13] === 0x90 && command === 0x10) this.#calibrate(bytes)
      const lights = bytes[13] === 0xb0 && command === 0x31 ? bytes[15] : undefined
      return { command, accepted, lights }
    }
    if (bytes[0] !== 0x30) return
    this.#power = battery(bytes[2])
    const [r, middle, l] = [bytes[3], bytes[4], bytes[5]]
    const bits = (n, ...masks) => masks.map(mask => Number(!!(n & mask)))
    const buttons = [...bits(r, 4, 8, 1, 2), ...bits(l, 64), ...bits(r, 64), ...bits(l, 128), ...bits(r, 128),
      ...bits(middle, 1, 2, 8, 4), ...bits(l, 2, 1, 8, 4)]
    const axes = [...this.#left.read(bytes, 6), ...this.#right.read(bytes, 9)]
    return { frame: { axes, buttons, home: !!(middle & 16), capture: !!(middle & 32) } }
  }
}

module.exports = { openSwitch, listenSwitch, switchProfile, outputProfile, blocks }
