'use strict'
const { compileReport, mapping } = require('./reports.cjs')
const { boundedLabel } = require('../packages/characters.cjs')

const builtins = new Map([
  ['switch-pro', [0x057e, 0x2009, 'Pro Controller', '02273f6dc72691d866a9637f5f0dbc525f95b5843e381bbb303e12567da96444']],
  ['horipad', [0x0f0d, 0x00f6, 'Lic Pro Controller', '33344323dbaccaa187af2fccaefa1e22ba2228c69bb019f5dcb7c52022e181c9']]
])

function check(ok, message) {
  if (!ok) throw new Error(message || 'Invalid controller profile')
}

function text(value, max = 120) {
  return boundedLabel(value, max) && value === value.trim()
}

function hardware(device, withUsage = false) {
  if (!device) return
  const { vendorID, productID, product, transport, usage } = device
  return JSON.stringify([vendorID, productID, product, transport, ...(withUsage ? [usage] : [])]).normalize()
}

function matchKey(kind, value) {
  return JSON.stringify([kind, value]).normalize()
}

function verifyDevice(device) {
  check(device && Object.keys(device).length === 5 &&
    Number.isInteger(device.vendorID) && device.vendorID > 0 && device.vendorID <= 65535 &&
    Number.isInteger(device.productID) && device.productID >= 0 && device.productID <= 65535 &&
    text(device.product) && ['USB', 'Bluetooth', 'Bluetooth Low Energy'].includes(device.transport) &&
    ['gamepad', 'joystick'].includes(device.usage), 'Incomplete controller identity')
}

function controllerID(value, bundled = false) {
  return text(value, 96) && /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(value) &&
    (bundled || !value.startsWith('teleos.'))
}

function compile(profile, bundled) {
  const { name, id, layout, driver, matches, device, version, report, axes, buttons } = profile
  check(controllerID(id, bundled), 'Invalid controller ID')
  check(text(name, 64) && !/^[.]|[/\\:]/.test(name) && Buffer.byteLength(name) <= 240 && text(version, 24))
  check(['standard', 'switch'].includes(layout) && Array.isArray(matches))
  const rules = matches.map(match => {
    check(match && Object.keys(match).length === 1)
    const [kind] = Object.keys(match)
    const value = match[kind]
    check(['vendor', 'category'].includes(kind) && text(value))
    return Object.freeze({ kind, value })
  })
  const special = builtins.get(driver)
  if (special) {
    verifyDevice(device)
    const [vendor, product, vendorName, digest] = special
    check(bundled && profile.manifest === digest && device.vendorID === vendor && device.productID === product &&
      device.product === vendorName && device.transport === 'Bluetooth' && device.usage === 'gamepad' &&
      layout === 'switch' && id === 'teleos.' + driver && !report &&
      rules.some(rule => rule.kind === 'vendor' && rule.value === vendorName), 'Unapproved built-in profile')
  } else {
    check(!id.startsWith('teleos.') && ['hid', 'gamecontroller'].includes(driver), 'Reserved controller identity')
  }
  if (driver === 'gamecontroller') check(!device && !report && rules.length > 0, 'Missing controller match')
  else {
    verifyDevice(device)
    check(!Object.keys(axes || {}).length && !Object.keys(buttons || {}).length)
  }
  const reader = driver === 'hid' ? compileReport(report) : null
  const hex = n => n.toString(16).padStart(4, '0')
  const gamepadID = device ? [hex(device.vendorID), hex(device.productID), special ? device.product : name].join('-') : name
  check(gamepadID.length <= 160, 'Controller label exceeds the game input limit')
  // The package contributes input labels and positions only. Even a rule
  // matching a bundled name cannot supply a verified driver or actuator.
  return Object.freeze({ id, name, version, gamepadID, driver, bundled, switchLayout: layout === 'switch',
    rules: Object.freeze(rules), map: mapping(buttons, axes), reader,
    device: device ? Object.freeze({ ...device }) : undefined })
}

class Profiles {
  #ids = new Set()
  #matches = new Set()
  #devices = new Set()
  #entries = []

  constructor(bundled = []) {
    for (const profile of bundled) this.#register(profile, true)
  }

  #register(profile, bundled) {
    const item = compile(profile, bundled)
    check(!this.#ids.has(item.id), 'Controller ID is already installed')
    const keys = item.rules.map(rule => matchKey(rule.kind, rule.value))
    check(new Set(keys).size === keys.length && keys.every(key => !this.#matches.has(key)),
      'Ambiguous controller match')
    const identity = hardware(item.device)
    check(!identity || !this.#devices.has(identity), 'Device is already mapped')
    this.#ids.add(item.id)
    if (identity) this.#devices.add(identity)
    for (const key of keys) this.#matches.add(key)
    this.#entries.push(item)
    return item
  }

  addPersonal(profile) { return this.#register(profile, false) }
  get entries() { return this.#entries.slice() }

  // Stable order is also used by the native adapter. Never let a personal
  // vendor rule outrank an existing built-in category.
  rules() {
    const result = []
    for (const bundled of [true, false]) {
      for (const kind of ['vendor', 'category']) {
        for (const [index, item] of this.#entries.entries()) {
          if (item.bundled !== bundled) continue
          for (const rule of item.rules) {
            if (rule.kind === kind) result.push({ index, ...rule })
          }
        }
      }
    }
    return result
  }

  standard(vendor, category) {
    const rule = this.rules().find(item => {
      const label = item.kind === 'vendor' ? vendor : category
      return typeof label === 'string' && item.value.normalize() === label.normalize()
    })
    return rule && this.#entries[rule.index]
  }

  // A descriptor match including the usage is required for custom reports.
  // Proprietary protocol support needs separate live hardware verification.
  direct(device) {
    if (!device) return
    const key = hardware(device, true)
    return this.#entries.find(item => item.reader && hardware(item.device, true) === key)
  }
}

module.exports = { Profiles, controllerID }
