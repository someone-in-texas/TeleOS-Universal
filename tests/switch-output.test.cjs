'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { sample } = require('../src/checks/switch.cjs')
const { SwitchPackets, lightMask, levels } = require('../src/input/switch-output.cjs')
const { menuEffect } = require('../src/input/motor.cjs')

const effect = (low, high) => ({ duration: 20, startDelay: 0, strongMagnitude: low, weakMagnitude: high })

test('PAD-12 restrict subcommands to a verified connection, legal seats and two fixed calibration blocks', () => {
  const pro = sample()
  for (const unverified of [null, pro.device, pro.profile, pro.profiles.entries[0], { ...pro.input }]) {
    assert.throws(() => new SwitchPackets(unverified))
  }
  for (const model of [pro, sample(false)]) {
    const commands = new SwitchPackets(model.input)
    for (const invalid of [0, 5, 1.5, NaN, 1n, '1', null, {}, undefined]) {
      assert.equal(lightMask(invalid), undefined)
      assert.equal(commands.lights(invalid), undefined)
    }
    function check(bytes, counter, data) {
      const expected = Buffer.alloc(49)
      expected.set([1, counter, 0, 1, 64, 64, 0, 1, 64, 64, ...data])
      assert.deepEqual(bytes, expected)
    }
    for (let i = 1; i <= 4; i++) check(commands.lights(i), i - 1, [0x30, [1, 3, 7, 15][i - 1]])
    check(commands.status(), 4, [0x31])
    check(commands.sleep(), 5, [0x06, 0])
    for (const key of [0, 'other', 'constructor', [0x10, 0x80]]) assert.equal(commands.calibration(key), undefined)
    if (model === pro) {
      check(commands.calibration('factory'), 6, [0x10, 0x3d, 0x60, 0, 0, 18])
      check(commands.calibration('user'), 7, [0x10, 0x10, 0x80, 0, 0, 22])
      check(commands.enable(), 8, [0x48, 1])
    } else {
      assert.equal(commands.calibration('factory'), undefined)
      assert.equal(commands.calibration('user'), undefined)
      assert.equal(commands.enable(), undefined)
      assert.equal(commands.rumble(menuEffect('back')), undefined)
      assert.equal(commands.rumble(null), undefined)
      check(commands.status(), 6, [0x31])
    }
  }
})

test('PAD-17 match the advertised Mac steps and both sides of Pro rounding decisions', () => {
  assert.equal(levels[5], 0.01988737822087165)
  assert.equal(levels[24], 0.1663780661615406)
  assert.equal(levels[56], 0.3866190414959607)
  // At these two boundaries the pinned Swift encoder picks the lower
  // step for the low band (4) and the higher step for the high band (57).
  const commands = new SwitchPackets(sample().input)
  const bytes = commands.rumble(effect(0.018305301637798706, 0.3908519688080353))
  assert.deepEqual([...bytes.subarray(2, 10)], [0, 115, 64, 66, 0, 115, 64, 66])
})

test('PAD-17 encode all 100 by 100 Pro band combinations and wrap each connection counter', () => {
  const commands = new SwitchPackets(sample().input)
  assert.equal(levels.length, 100)
  assert.equal(levels[0], 0)
  assert.equal(levels[99], 1)
  assert.ok(Object.isFrozen(levels))
  let counter = 0
  for (const [low, strong] of levels.entries()) {
    if (low) assert.ok(strong > levels[low - 1])
    for (const [high, weak] of levels.entries()) {
      const b = commands.rumble(effect(strong, weak))
      assert.equal(b.byteLength, 49)
      assert.equal(b[0], 0x10)
      assert.equal(b[1], counter++ % 16)
      assert.equal(b[2], 0)
      assert.equal(b[3], 1 + high * 2)
      assert.equal(b[4], low % 2 ? 192 : 64)
      assert.equal(b[5], 64 + Math.floor(low / 2))
      assert.ok(b.subarray(2, 6).equals(b.subarray(6, 10)))
      assert.ok(b.subarray(10).every(value => value === 0))
    }
  }
})

test('PAD-17 preserve zero as silence, round positive values and reject invalid requests before encoding', () => {
  const commands = new SwitchPackets(sample().input)
  for (const invalid of [undefined, {}, effect(.4, NaN), effect(-.1, 1), effect(0, 1.01),
    { ...effect(.3, .4), startDelay: -1 }, { ...effect(.3, .4), duration: 5001 }]) {
    assert.equal(commands.rumble(invalid), undefined)
  }
  assert.deepEqual([...commands.rumble(null).subarray(0, 10)], [16, 0, 0, 1, 64, 64, 0, 1, 64, 64])
  assert.deepEqual([...commands.rumble(effect(Number.MIN_VALUE, Number.MIN_VALUE)).subarray(2, 6)], [0, 3, 192, 64])
  for (let i = 1; i < levels.length - 1; i++) {
    const middle = (levels[i] + levels[i + 1]) / 2
    const bytes = commands.rumble(effect(middle - 1e-10, middle + 1e-10))
    assert.equal(bytes[3] >> 1, i + 1)
    assert.equal(2 * (bytes[5] - 64) + (bytes[4] >> 7), i)
  }
})
