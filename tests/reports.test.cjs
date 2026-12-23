'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { axes, compileReport, mapping } = require('../src/input/reports.cjs')
const { frame } = require('../src/input/frames.cjs')
const { neutral } = require('../src/input/gate.cjs')

const axis = (name, byte, format, options) => ({ kind: 'axis', name, byte, format, ...options })
const bit = (name, byte, bit) => ({ kind: 'button', name, byte, bit })
const hat = (byte, shift = 0, first = 0) => ({ kind: 'hat', byte, shift, first })
const trigger = (name, byte, options) => ({ kind: 'trigger', name, byte, ...options })
const unit = fields => compileReport({ id: 0, bytes: 3, fields })

test('PAD-04 only a full input with matching leading and external IDs reaches the decoder', () => {
  const spec = { id: 7, bytes: 3, fields: [bit('home', 1, 0), bit('capture', 1, 1), hat(1, 4, 1), bit('east', 2, 7)] }
  const report = compileReport(spec)
  assert.equal(report.hasCapture, true)
  const input = Buffer.from([99, 7, 0x23, 0x80, 99]).subarray(1, 4)
  for (const data of [null, [], [...input], input.subarray(1), Buffer.from([0, 0, 0]), Buffer.alloc(4)]) {
    assert.equal(report.decode(7, data), null)
  }
  assert.equal(report.decode(0, input), null)
  spec.fields[0].bit = 3
  const state = report.decode(7, input)
  assert.equal(state.home, true)
  assert.equal(state.capture, true)
  assert.deepEqual(state.buttons, [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1])
  const page = frame(0, { ...state, id: 'test' })
  assert.equal(page.buttons.length, 16)
  assert.equal('capture' in page || 'home' in page || 'rumble' in page, false)
})

test('PAD-04 independent mask bits, both hat bases, all diagonals and reserved values', () => {
  const directions = ['1000', '1001', '0001', '0101', '0100', '0110', '0010', '1010']
  for (const first of [0, 1]) {
    const report = unit([hat(0, 2, first), bit('west', 0, 0), bit('south', 0, 7)])
    for (let value = 0; value < 16; value++) {
      const state = report.decode(0, Uint8Array.of(0x81 | (value << 2), 0, 0))
      assert.equal(state.buttons.slice(12).join(''), directions[value - first] || '0000')
      assert.equal(state.buttons[0] + state.buttons[2], 2)
    }
  }
})

test('PAD-04 signed and unsigned little and big endian, asymmetric centers, clamping and dead zones', () => {
  for (const format of ['u8', 's8', 'u16le', 's16le', 'u16be', 's16be']) {
    const eight = format.endsWith('8')
    const signed = format.startsWith('s')
    const lo = signed ? eight ? -128 : -32768 : 0
    const hi = lo + (eight ? 255 : 65535)
    const mid = (hi + lo + 1) / 2
    const reader = unit([axis('rightY', 1, format)])
    for (const [n, expected] of [[lo, -1], [mid, 0], [mid + 1, 0], [hi, 1]]) {
      const word = [n & 255, (n >> 8) & 255]
      const input = Uint8Array.of(87, ...(format.endsWith('be') ? word.reverse() : word))
      assert.equal(reader.decode(0, input).axes[3], expected, format)
    }
  }
  const custom = unit([axis('leftY', 0, 'u8', { min: 16, center: 116, max: 166, invert: true }),
    trigger('leftTrigger', 1, { min: 50, max: 150 }), trigger('rightTrigger', 2)])
  for (const [n, value] of [[0, 1], [66, .5], [105, .11], [106, 0], [116, 0], [121, 0], [141, -.5], [255, -1]]) {
    const { axes, buttons } = custom.decode(0, Uint8Array.of(n, n, n))
    assert.equal(axes[1], value)
    assert.equal(buttons[6], Math.min(1, Math.max(0, (n - 50) / 100)))
    assert.equal(buttons[7], n / 255)
  }
})

test('PAD-04 reject ambiguous targets and out-of-range fields before reading input', () => {
  const s = bit('south', 0, 7)
  for (const fields of [[], [s, bit('west', 0, 7)], [s, bit('south', 1, 0)], [bit('home', 3, 2)],
    [bit('invalid', 2, 0)], [bit('south', 0, 8)], [hat(0), bit('left', 2, 3)], [s, hat(0, 4)],
    [hat(1, 0, 2)], [hat(2, -1)], [hat(0), hat(1)], [trigger('right', 0)], [trigger('rightTrigger', 0, { min: 255 })],
    [axis('leftX', 2, 's16be')], [axis('leftX', 1, 'u16le'), bit('capture', 2, 7)],
    [axis('rightY', 1, 's8', { invert: 1 })], [axis('leftX', 1, 'u8', { min: -1 })],
    [axis('leftX', 0, 's8', { center: -128 })], [axis('leftX', 0, 'u8', { max: 1 })],
    [axis('rightX', 0, 'constructor')], [{ ...s, path: 'unused' }], [{ kind: 'output' }]]) {
    assert.throws(() => unit(fields), RangeError)
  }
  for (const [id, bytes] of [[0, 0], [0, 513], [256, 8], [1, 1], [1, 2], [-1, 4]]) {
    assert.throws(() => compileReport({ id, bytes, fields: [s] }))
  }
  assert.equal(compileReport({ id: 0, bytes: 512, fields: [bit('menu', 511, 0)] }).bytes, 512)
})

test('PAD-03 signed permutations and button remaps count implicit sources and reserve console actions', () => {
  for (const [buttons, sticks] of [[{ east: 'south' }], [{ capture: 'south' }], [{ south: 'capture', capture: 'none' }],
    [{ south: 'home' }], [{ home: 'south' }], [{ south: 'toString' }], [{}, { leftX: '-rightY' }],
    [{}, { rightX: 'none' }], [{}, { leftY: '--leftY' }]]) assert.throws(() => mapping(buttons, sticks))
  const buttons = { south: 'east', east: 'none', capture: 'south' }
  const sticks = { leftX: '-rightY', rightY: 'leftX', rightX: '-rightX' }
  const transform = mapping(buttons, sticks)
  const values = [1, .27, ...Array(14).fill(0)]
  const input = { ...neutral, buttons: values, axes: [.5, -.05, 1, .7], home: true }
  const mapped = transform(input)
  assert.equal(mapped.home, true)
  assert.equal(mapped.capture, true)
  assert.deepEqual(mapped.axes, [-.7, 0, -1, .5])
  assert.deepEqual(mapped.buttons.slice(0, 2), [.27, 0])
  assert.equal(mapping()({ ...neutral, capture: true }).capture, true)
  assert.throws(() => transform({ ...input, axes }))
  assert.deepEqual(input.buttons, values)
})
