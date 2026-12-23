'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Profiles } = require('../src/input/profiles.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')

const example = {
  id: 'example.keys', name: 'Example Keys', version: '1.0', driver: 'gamecontroller', layout: 'switch',
  matches: [{ vendor: 'Local Keys' }], axes: { leftY: '-leftY' }, buttons: { south: 'east', east: 'south' }
}
const hid = {
  id: 'example.hid', name: 'Local Pad', version: '1.0', driver: 'hid', layout: 'standard',
  matches: [{ category: 'Custom' }], report: { id: 0, bytes: 1, fields: [{ kind: 'button', byte: 0, name: 'home', bit: 2 }] },
  device: { vendorID: 660, productID: 5, transport: 'Bluetooth Low Energy', product: 'Local', usage: 'joystick' }
}

test('PAD-01 prefer bundled rules, then exact vendor before category, with stable native rule ordinals', () => {
  const builtIn = { ...example, id: 'example.other', name: 'Other', matches: [{ vendor: 'Other Keys' }] }
  const profiles = new Profiles([hid, builtIn])
  const personal = profiles.addPersonal({ ...example, bundled: true })
  assert.equal(personal.bundled, false)
  assert.deepEqual(profiles.rules().map(item => [item.index, item.kind]), [[1, 'vendor'], [0, 'category'], [2, 'vendor']])
  assert.equal(profiles.standard('Local Keys', 'Custom').id, hid.id)
  assert.equal(profiles.standard('Other Keys', 'Custom').id, builtIn.id)
  assert.equal(profiles.standard('Local Keys', ''), personal)
  assert.equal(profiles.standard('local keys', ''), undefined)
  assert.equal(profiles.standard('Other Keys ', undefined), undefined)
  assert.equal(profiles.standard(null, 'Custom').id, hid.id)
  assert.equal(profiles.standard(null, ''), undefined)
})

test('PAD-01 duplicates and invalid profiles do not reserve a partial identity or gain built-in rights', () => {
  const profiles = new Profiles([hid])
  const rules = profiles.rules()
  for (const candidate of [
    { ...example, id: hid.id }, { ...example, matches: [...hid.matches] },
    { ...example, matches: [...example.matches, ...example.matches] },
    { ...example, id: 'teleos.new' }, { ...example, driver: 'horipad', bundled: true },
    { ...example, name: 'bad/name' }, { ...example, matches: [] },
    { ...example, matches: [{ vendor: '' }] }, { ...example, device: hid.device },
    { ...example, matches: [{ vendor: 'Example', category: 'Other' }] },
    { ...hid, id: 'other.hid', matches: [], device: { ...hid.device, usage: 'gamepad' } },
    { ...hid, id: 'other.hid', matches: [], device: { ...hid.device, vendorID: 0 } },
    { ...hid, report: undefined }, { ...hid, driver: 'switch-pro', id: 'teleos.switch-pro' }
  ]) {
    assert.throws(() => profiles.addPersonal(candidate))
    assert.deepEqual(profiles.rules(), rules)
  }
  assert.equal(profiles.addPersonal(example).name, example.name)
  assert.equal(profiles.entries.length, 2)
})

test('PAD-05 require the full identity for raw reports and keep reserved controls private', () => {
  const profiles = new Profiles([hid])
  const device = { ...hid.device }
  const input = profiles.direct(device)
  assert.equal(input.gamepadID, '0294-0005-Local Pad')
  assert.equal(input.reader.decode(0, new Uint8Array([4])).home, true)
  assert.equal(profiles.direct({}), undefined)
  for (const field of Object.keys(device)) {
    assert.equal(profiles.direct({ ...device, [field]: null }), undefined)
  }
  assert.equal(profiles.direct({ ...device, usage: 'gamepad' }), undefined)
  assert.equal(profiles.direct({ ...device, product: 'local' }), undefined)
  assert.equal(profiles.direct({ ...device, transport: 'Bluetooth' }), undefined)
})

test('PAD-03 apply the profile before menu navigation, game input and the button tester', () => {
  const actions = []
  const hub = new ControllerHub({ action: key => actions.push(key) })
  const profile = new Profiles().addPersonal({ ...example, rumble: true, verifiedHoripad: true })
  hub.context({ active: true, playing: false, count: 4, panel: null, usingPad: true, haptics: true })
  hub.event({ kind: 'add', token: 1, key: 2, profile, switchLayout: false, rumble: false })
  const send = frame => hub.event({ kind: 'state', token: 1, frame })
  send(neutral)
  send({ ...neutral, buttons: [1, ...Array(15).fill(0)], axes: [0, .4, 0, 0] })
  assert.deepEqual(actions, ['select'])
  const frame = hub.frames()[0]
  assert.equal(frame.id, 'Example Keys')
  assert.equal(frame.switchLayout, true)
  assert.deepEqual(frame.axes, [0, -.4, 0, 0])
  assert.deepEqual(frame.buttons.slice(0, 2), [0, 1])
  assert.equal(frame.rumble, undefined)
  assert.equal(frame.verifiedHoripad, undefined)
  send(neutral)
  send({ ...neutral, home: true })
  assert.deepEqual(actions, ['select', 'home'])
})
