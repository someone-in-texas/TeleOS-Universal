'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { openSwitch, switchProfile, blocks } = require('../src/input/switch.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { sample, pair, full, reply } = require('../src/checks/switch.cjs')

test('PAD-06 require the reviewed profile, exact Bluetooth identity and every descriptor byte', () => {
  for (const pro of [false, true]) {
    const { profiles, profile, device, descriptor, input } = sample(pro)
    assert.equal(switchProfile(input), profiles.entries[0])
    assert.equal(switchProfile({ ...input }), undefined)
    assert.equal(switchProfile(profile), undefined)
    assert.equal(descriptor.length, 170)
    assert.equal(openSwitch(new Profiles(), device, descriptor), undefined)
    assert.throws(() => new Profiles([{ ...profile, manifest: '0'.repeat(64) }]))
    assert.throws(() => new Profiles().addPersonal(profile))
    for (const key of Object.keys(device)) {
      assert.equal(openSwitch(profiles, { ...device, [key]: null }, descriptor), undefined)
    }
    for (const change of [{ product: device.product.toLowerCase() }, { usage: 'joystick' },
      { transport: 'USB' }, { transport: 'Bluetooth Low Energy' }, { vendorID: device.vendorID + 1 }]) {
      assert.equal(openSwitch(profiles, { ...device, ...change }, descriptor), undefined)
    }
    const distinct = { ...device, serial: 'ignored', address: 'unreported' }
    const accepted = openSwitch(profiles, distinct, new Uint8Array(descriptor))
    assert.deepEqual(Object.keys(accepted), [])
    assert.deepEqual(switchProfile(accepted).device, device)
    for (const bad of [descriptor.subarray(0, -1), Buffer.concat([descriptor, Buffer.of(0)]), [...descriptor], null]) {
      assert.equal(openSwitch(profiles, device, bad), undefined)
    }
    for (let i = 0; i < descriptor.length; i++) {
      const changed = Buffer.from(descriptor)
      changed[i] ^= 1
      assert.equal(openSwitch(profiles, device, changed), undefined)
    }
  }
})

test('PAD-06 simple reports keep switch positions, reserved controls and the low hat nibble', () => {
  const { input } = sample(false)
  const bytes = Buffer.from([0x3f, 0x81, 0x39, 0xa7, 0, 0, 255, 255, 255, 127, 0, 128])
  const result = input.read(bytes)
  assert.deepEqual(result.frame, { buttons: [1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0],
    home: true, capture: true, axes: [-1, 1, 0, 0] })
  assert.equal(input.power, null)
  bytes.fill(0, 1)
  assert.equal(result.frame.capture, true)
  bytes[3] = 15
  assert.deepEqual(input.read(bytes).frame.buttons, Array(16).fill(0))
  for (const length of [0, 1, 11, 12, 13, 48, 49, 50, 512]) {
    for (const id of [0, 0x30, 0x21, 0x3f, 255]) {
      const b = Buffer.alloc(length)
      b[0] = id
      const valid = (length === 12 && id === 0x3f) || (length === 49 && [0x21, 0x30].includes(id))
      assert.equal(!!input.read(b), valid)
    }
  }
  for (const invalid of [null, undefined, 0x3f, Array.from(bytes), new Uint16Array(6)]) {
    assert.equal(input.read(invalid), undefined)
  }
})

test('PAD-06 decode packed full axes, dead zone, all button bits and independent battery replies', () => {
  const { input } = sample()
  const bytes = full([0, 4095], [2048 + 157, 2048 - 158], 0x21)
  bytes.set([0x46, 0x3a, 0x89], 3)
  assert.deepEqual(input.read(bytes).frame, { buttons: [1, 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0],
    axes: [-1, -1, 0, Math.fround(158 / 1434)], home: true, capture: true })
  assert.deepEqual(input.power, { bars: 1, status: 1 })
  const readback = reply(0x31, 0xb0, 0x10)
  readback[15] = 0x93
  assert.deepEqual(input.read(readback), { command: 49, accepted: true, lights: 0x93 })
  assert.deepEqual(input.power, { bars: 0, status: 3 })
  assert.equal(input.read(reply(0x31, 0x30, 0x40)).accepted, false)
  assert.deepEqual(input.power, { bars: 0, status: 3 })
  assert.equal(input.read(reply(0x31, 0x80, 0x80)).lights, undefined)
  assert.deepEqual(input.power, { bars: 4, status: 4 })
  input.read(reply(0x06, 0x80, 0xff))
  assert.equal(input.power, null)
})

function calibrate(user, both = false) {
  const b = reply(16, 0x90)
  b.set(user ? blocks.user : blocks.factory, 15)
  if (user) {
    b.set([178, 161], 20)
    if (both) b.set([178, 161], 31)
    for (const i of [22, 28, 36, 39]) pair(b, i, 800, 800)
    for (const i of [25, 33]) pair(b, i, 2200, 2200)
  } else {
    for (const i of [20, 35]) pair(b, i, 1000, 1000)
    for (const i of [26, 32]) pair(b, i, 500, 500)
    for (const i of [23, 29]) pair(b, i, 2000, 2000)
  }
  return b
}

test('PAD-06 validate each stick separately and keep the first accepted user override in either order', () => {
  const bytes = full([2400, 1800], [2600, 2400])
  for (const userFirst of [false, true]) {
    const { input } = sample()
    input.read(calibrate(userFirst))
    input.read(calibrate(!userFirst))
    assert.deepEqual(input.read(bytes).frame.axes, [.25, .5, Math.fround(.6), Math.fround(-.4)])
    const other = calibrate(true, true)
    pair(other, 25, 1600, 1600)
    input.read(other)
    input.read(calibrate(false))
    assert.deepEqual(input.read(bytes).frame.axes, [.25, .5, .5, -.25])
  }
  const invalid = calibrate(true, true)
  pair(invalid, 28, 255, 3072)
  const { input } = sample()
  input.read(invalid)
  input.read(calibrate(false))
  assert.deepEqual(input.read(bytes).frame.axes, [Math.fround(.4), Math.fround(.4), .5, -.25])
  const untouched = sample(false).input
  const raw = untouched.read(bytes)
  untouched.read(calibrate(true, true))
  assert.deepEqual(untouched.read(bytes), raw)
  for (const offset of [0, 13, 14, 15, 16, 17, 18, 19]) {
    const changed = calibrate(false)
    changed[offset] ^= 1
    const original = sample().input
    original.read(changed)
    assert.deepEqual(original.read(bytes), raw)
  }
})
