'use strict'
const assert = require('node:assert/strict')
const { compare } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { buttons, axes } = require('../src/input/reports.cjs')

const xml = [], samples = [], reports = []
const match = '<match vendor="Test Pad"/>'
const device = '<device vendorID="0xf00d" productID="0x1234" product="Test Pad" transport="USB" usage="gamepad"/>'
function add(driver, body, layout = 'standard') {
  return xml.push('<controller schema="1" id="test.pad" name="Sample" version="1.0" driver="' +
    driver + '" layout="' + layout + '">' + body + '</controller>') - 1
}

function mapped(body, layout) {
  const profile = add('gamecontroller', match + body, layout)
  for (const [i, sticks] of [[1, -.75, .5, -.25], [-.11, .10999999, 2, -2]].entries()) {
    samples.push({ profile, home: !i, capture: !!i, axes: sticks,
      buttons: buttons.map((_, index) => (i ? 16 - index : index) / 16) })
  }
}

function hid(fields, id = 1, bytes = 4) {
  return add('hid', device + '<report id="' + id + '" bytes="' + bytes + '">' + fields + '</report>')
}

function frame(profile, id, bytes) { reports.push({ profile, id, bytes }) }

function vary(source, key, values) {
  const field = new RegExp(' ' + key + '="[^"]*"')
  for (const value of values) {
    xml.push(source.replace(field, value == null ? '' : ' ' + key + '="' + value + '"'))
  }
}

// Check implicit destinations, swaps, disabled sources and reservation
// of Home and Capture. Cover every signed permutation of all four axes.
mapped('')
const keys = [...buttons, 'capture']
for (const name of keys) {
  for (const source of [...keys, 'none', 'home', '', 'south ']) {
    mapped('<buttons ' + name + '="' + source + '"/>')
  }
  for (const source of keys) {
    if (keys.indexOf(name) < keys.indexOf(source)) {
      mapped('<buttons ' + name + '="' + source + '" ' + source + '="' + name + '"/>')
    }
    if (name !== source) mapped('<buttons ' + name + '="' + source + '" ' + source + '="none"/>', 'switch')
  }
}
function permutations(rest, order = []) {
  if (rest.length) {
    for (const name of rest) permutations(rest.filter(other => other !== name), [...order, name])
    return
  }
  for (let mask = 0; mask < 16; mask++) {
    const attrs = axes.map((key, i) => key + '="' + (mask & (1 << i) ? '-' : '') + order[i] + '"')
    mapped('<axes ' + attrs.join(' ') + '/>')
  }
}
permutations(axes)
for (const value of ['', '--leftX', 'none', 'leftY', '-leftY', 'x', '- leftX']) {
  mapped('<axes leftX="' + value + '"/>')
}
for (const rule of ['', match + match, '<match/>', '<match vendor="Test Pad" category="Test"/>',
  '<match category="Test"/>', '<match vendor="Test"/><match category="Test"/>',
  '<match vendor="Café"/><match vendor="Cafe&#x301;"/>', match + '<buttons/><buttons/>', match + device]) {
  add('gamecontroller', rule)
}

const button = '<button name="south" byte="1" bit="0"/>'
const fixture = xml[hid(button)]
const numeric = [null, '', '-1', '-0', '0', '1', '2', '3', '4', '7', '8', '255', '256', '512', '513',
  '65535', '65536', ' 0x1 ', '0X02', '0xff', '0x+1', '0x-0', '0x-1', '+1',
  '1.0', '1e1', '00', '0x', '0xgg', '2'.repeat(120)]
for (const name of ['vendorID', 'productID', 'bytes', 'byte', 'bit']) vary(fixture, name, numeric)
vary(fixture, 'transport', [null, 'Bluetooth', 'Bluetooth Low Energy', 'bluetooth', ' USB ', 'Wireless', ''])
vary(fixture, 'usage', [null, '', '5', 'joystick', 'gamePad'])
vary(fixture, 'product', [null, '', 'Sample &amp; Pad', '製品', 'x'.repeat(120), 'x'.repeat(121), 'e\u0301'.repeat(100)])
vary(fixture, 'layout', [null, 'switch', '', 'Standard'])
vary(fixture, 'driver', [null, 'switch-pro', 'horipad', 'gamecontroller', 'HID', ' hid '])
vary(fixture, 'id', [null, 'teleos.test', 'a.b', 'a.B', '.pad', 'a.b.', 'a.'.repeat(47) + 'a'])
vary(fixture, 'name', [null, '.pad', 'My:Pad', 'Pad/', '🎮', 'a'.repeat(64), 'a'.repeat(65),
  'é'.repeat(64), 'e\u0301'.repeat(64), '🇫🇷'.repeat(30)])
for (const id of numeric) hid(button, id)
for (const name of [...buttons, 'home', 'capture', 'leftX', 'hat', 'other']) {
  const field = '<button name="' + name + '" byte="1" bit="7"/>'
  const profile = hid(field)
  frame(profile, 1, [1, 128, 0, 0])
  hid(field + button)
  hid(field + '<button name="' + name + '" byte="2" bit="1"/>')
  hid(field + '<hat byte="1" shift="4"/>')
  hid(field + '<hat byte="2"/>')
  hid('<trigger name="' + name + '" byte="2"/>')
}
for (const shift of [-1, 0, 1, 2, 3, 4, 5]) {
  for (const first of [-1, 0, 1, 2]) {
    const hat = '<hat byte="0" shift="' + shift + '" first="' + first + '"/>'
    const profile = hid(hat, 0, 1)
    for (let i = 0; i < 16; i++) frame(profile, 0, [(i << shift) & 255])
    hid(hat + '<button name="capture" byte="0" bit="3"/>', 0, 1)
  }
}
for (const format of ['u8', 's8', 'u16le', 's16le', 'u16be', 's16be', 'u16', 'float', '']) {
  for (const calibration of ['', ' min="1" center="96" max="126"', ' min="-90" max="100"',
    ' min="128" max="128"', ' center="-2"', ' center="127"', ' min="1" max="2"']) {
    for (const invert of ['true', 'false', '1']) {
      const axis = '<axis byte="1" name="rightY" format="' + format + '"' + calibration + ' invert="' + invert + '"/>'
      const profile = hid(axis)
      for (const value of [0, 1, 17, 96, 126, 127, 128, 129, 240, 255]) frame(profile, 1, [1, value, 255 - value, 0])
      hid(axis, 1, 2)
      hid(axis + button)
    }
  }
}
for (const [min, max] of [[0, 255], [10, 210], [254, 255], [0, 0], [255, 0], [1, 256]]) {
  const profile = hid('<trigger byte="1" name="rightTrigger" min="' + min + '" max="' + max + '"/>', 255, 2)
  for (let i = 0; i <= 255; i++) frame(profile, 255, [255, i])
}
// A full personal report can map 18 buttons and both sticks. Exercise
// each bit alone, then all fields together and near the dead zone.
const digital = [...buttons, 'home', 'capture'].map((name, i) =>
  '<button name="' + name + '" byte="' + (1 + (i >> 3)) + '" bit="' + (i % 8) + '"/>').join('')
const full = hid(digital + '<axis name="leftX" byte="4" format="s8" min="0x-80" max="0x+7f"/>' +
  '<axis name="leftY" byte="5" format="s16be" invert="true"/>' +
  '<axis name="rightX" byte="7" format="u16le"/>' +
  '<axis name="rightY" byte="9" format="u8" min="0" center="100" max="200"/>', 7, 10)
for (let i = 0; i < 18; i++) {
  const data = [7, 0, 0, 0, 0, 0, 0, 0, 128, 100]
  data[1 + (i >> 3)] = 1 << (i % 8)
  frame(full, 7, data)
}
for (let i = 0; i < 256; i++) frame(full, 7, [7, 255, 255, 3, i, i, 255 - i, i, 255 - i, i])
for (const size of [2, 512]) {
  const profile = hid('<button name="capture" byte="' + (size - 1) + '" bit="7"/>', 255, size)
  for (const n of [size - 1, size, size + 1]) {
    frame(profile, 255, Array(n).fill(255))
    frame(profile, 255, Array(n).fill(0))
    frame(profile, 0, Array(n).fill(255))
  }
}

// Match the precision of PadState, including the sign of each axis.
const storage = new DataView(new ArrayBuffer(4))
function bits(state) {
  if (!state) return null
  const values = [...state.buttons, ...state.axes].map(n => {
    storage.setFloat32(0, n)
    return storage.getUint32(0)
  })
  return [...values, Number(state.home), Number(state.capture)]
}

function describe(item) {
  if (!item) return null
  const { id, gamepadID, driver, switchLayout, device, reader } = item
  const result = { id, gamepadID, driver, switchLayout }
  if (device) result.device = { ...device, usage: device.usage === 'gamepad' ? 5 : 4 }
  if (reader) result.report = { id: reader.id, bytes: reader.bytes, hasCapture: reader.hasCapture }
  return result
}

function check(live = false) {
  const inputs = { xml, reports, samples }
  const items = xml.map(text => {
    try { return new Profiles().addPersonal(personalProfile(Buffer.from(text))) }
    catch (error) {
      assert.ok(error.constructor === Error || error.constructor === RangeError, 'Expected a profile rejection')
      return null
    }
  })
  const observed = {
    profiles: items.map(describe),
    reports: reports.map(({ profile, id, bytes }) => bits(items[profile]?.reader?.decode(id, Uint8Array.from(bytes)))),
    samples: samples.map(sample => bits(items[sample.profile]?.map(sample)))
  }
  assert.ok(observed.reports.some(Boolean) && observed.samples.some(Boolean))
  checkResults('profiles', inputs, observed, live ? compare('Profile', inputs) : undefined)
  const accepted = items.filter(Boolean).length
  return { accepted, rejected: items.length - accepted, reports: reports.length, samples: samples.length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
module.exports.xml = Object.freeze(xml)
