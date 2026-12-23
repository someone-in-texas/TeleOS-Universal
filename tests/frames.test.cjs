'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { frame, centered, GameInputs } = require('../src/input/frames.cjs')

function device(id, fields = {}) {
  return { id, buttons: Array(16).fill(0), axes: Array(4).fill(0), ...fields }
}

test('PAD-13 frames keep only bounded standard control positions', () => {
  const source = device('Wireless HORIPAD', { home: true, serial: 'do not export', capture: true,
    rumble: { id: 'unverified' }, axes: [-5, -0.08, 0.11, 7] })
  source.buttons[6] = 0.7
  source.buttons[7] = 2
  const pad = frame(1, source)
  assert.deepEqual(Object.keys(pad), ['index', 'id', 'buttons', 'axes', 'switchLayout', 'verifiedHoripad'])
  assert.deepEqual(pad.axes, [-1, 0, 0.11, 1])
  assert.deepEqual(pad.buttons.slice(6, 8), [0.7, 1])
  assert.equal(pad.verifiedHoripad, false)
  source.buttons[6] = 0
  assert.equal(pad.buttons[6], 0.7)
  assert.throws(() => { pad.buttons[6] = 0 })
  for (const values of [{ id: '../name' }, { buttons: Array(16) }, { axes: [0, 0, 0, NaN] },
    { id: '' }, { axes: [0, 1] }, { buttons: Array(16).fill(Infinity) }]) {
    assert.throws(() => frame(0, device('Test', values)))
  }
})

test('PAD-15 sparse changes retain other snapshots and reject incomplete updates', () => {
  const inputs = new GameInputs(4)
  const first = device('Test One')
  const fourth = device('Test Four')
  inputs.update([first, null, null, fourth])
  const change = inputs.changes()
  assert.equal(change[0], 'input')
  assert.equal(change[1][3].index, 3)
  assert.equal(inputs.changes(), null)
  assert.throws(() => inputs.update([first, fourth]))
  assert.throws(() => inputs.update([first, null, null, device('Bad', { axes: [] })]))
  assert.equal(inputs.changes(), null)
  first.buttons[1] = 1
  inputs.update([first, null, null, fourth])
  assert.deepEqual(inputs.changes(), ['inputAt', 0, frame(0, first)])
  inputs.update([null, null, null, fourth])
  assert.deepEqual(inputs.changes(), ['inputAt', 0, null])
})

test('PAD-16 neutral gating applies to new, reenabled and resumed seats', () => {
  const inputs = new GameInputs(2)
  const second = device('Test')
  const sample = () => {
    inputs.update([null, second, null, null])
    return inputs.changes()
  }
  second.buttons[0] = 1
  assert.equal(sample()[2].buttons[0], 0)
  assert.equal(sample(), null)
  second.buttons[0] = 0
  assert.equal(sample(), null)
  second.buttons[0] = 1
  assert.equal(sample()[2].buttons[0], 1)
  inputs.limit(1)
  assert.equal(sample(), null)
  inputs.limit(2)
  assert.equal(sample()[2].buttons[0], 0)
  second.buttons[0] = 0
  sample()
  second.axes[0] = 1
  assert.equal(sample()[2].axes[0], 1)
  assert.equal(inputs.resume()[1].axes[0], 0)
  assert.equal(sample(), null)
  assert.equal(centered(device('Test', { home: true })), false)
  assert.equal(centered(device('Test', { capture: true })), false)
})
