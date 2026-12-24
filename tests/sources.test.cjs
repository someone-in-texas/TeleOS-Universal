'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { InputSources } = require('../src/input/sources.cjs')
const { Protocol } = require('../src/input/protocol.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')

const pad = personalProfile(readFileSync(join(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml')))
const rest = Buffer.from([1, 0, 8, 128])
const flip = Buffer.from([1, 1, 1, 255])

function setup(profile = pad) {
  const profiles = new Profiles([profile])
  const actions = [], output = [], connections = []
  let time = 10
  const now = () => time
  const protocol = new Protocol('virtual', 'test', profiles)
  const event = text => protocol.read(Buffer.from(text + '\n'), item => {
    if (item.kind !== 'ready') sources.system(item)
  })
  const hub = new ControllerHub({
    output: async (token, ...args) => { output.push([sources.outputToken(token), ...args]); return true },
    action: (...args) => actions.push(args),
    changed: (kind, index) => connections.push([kind, index])
  }, now)
  const sources = new InputSources(profiles, item => hub.event(item), now)
  event('ready 2 virtual test ' + profiles.rules().length)
  const next = amount => { time += amount; sources.tick() }
  const add = (token, alias = 1, mask = 0) => {
    event('add ' + token + ' ' + token + ' 0 1 ' + alias)
    event('state ' + token + ' ' + mask + ' 0 0 0 0 0 0')
  }
  const remove = token => event('drop ' + token)
  const direct = key => sources.open(pad.device, key)
  hub.context({ active: true, count: 4, usingPad: true, panel: null, playing: false, haptics: true })
  return { profiles, actions, hub, output, connections, sources, event, next, add, remove, direct }
}

test('PAD-04 an exact report is needed before replacing system input, and actions wait for neutral', () => {
  const { actions, hub, sources, next, add, direct } = setup()
  add(1)
  next(349)
  assert.equal(hub.devices.size, 0)
  next(1)
  const alias = hub.players[0]
  assert.equal(alias.id, 'Example Test Pad')
  assert.ok(alias.motor)
  const reader = direct()
  for (const [id, bytes] of [[0, rest], [1, Buffer.alloc(4)], [1, rest.slice(1)], [1, Buffer.concat([rest, rest])]]) {
    assert.equal(reader.input(id, bytes), false)
    assert.equal(hub.players[0], alias)
  }
  assert.equal(reader.input(1, flip), true)
  assert.equal(hub.players[0].id, 'f00d-1234-Test Pad')
  assert.equal(hub.devices.size, 1)
  assert.equal(hub.players[0].motor, null)
  assert.equal(sources.outputToken(hub.players[0].token), undefined)
  assert.equal(hub.frames()[0].buttons[0], 0)
  assert.equal(actions.length, 0)
  reader.input(1, rest)
  reader.input(1, flip)
  const sample = hub.frames()[0]
  assert.deepEqual(sample.axes, [1, 0, 0, 0])
  assert.deepEqual(sample.buttons.slice(12), [1, 0, 0, 1])
  assert.equal(sample.buttons[0], 1)
  reader.input(1, rest)
  reader.input(1, Buffer.from([1, 4, 8, 128]))
  reader.input(1, Buffer.from([1, 4, 8, 128]))
  reader.input(1, Buffer.from([1, 6, 8, 128]))
  assert.deepEqual(actions.slice(-2).map(row => row[0]), ['capture', 'home'])
  reader.close()
  reader.close()
  assert.equal(reader.input(1, flip), false)
  assert.equal(hub.devices.size, 0)
  next(350)
  assert.equal(hub.players[0].id, alias.id)
  assert.notEqual(hub.players[0].token, alias.token)
  assert.notEqual(hub.players[0].motor.device.id, alias.motor.device.id)
})

test('PAD-05 late direct arrivals remove surplus aliases in reverse order without moving another profile', () => {
  const { sources, hub, next, add, remove, direct, connections } = setup()
  add(1, 0)
  add(2)
  next(35)
  add(3)
  next(315)
  assert.equal(hub.devices.size, 2)
  next(35)
  const [other, first, second] = hub.players
  assert.equal(sources.outputToken(first.token), 2)
  assert.equal(sources.outputToken(second.token), 3)
  const one = direct(1)
  one.input(1, rest)
  assert.deepEqual(connections.slice(-2), [['drop', 2], ['add', 2]])
  assert.equal(hub.players[0], other)
  assert.equal(hub.players[1], first)
  assert.equal(sources.outputToken(second.token), undefined)
  const two = direct(2)
  two.input(1, rest)
  assert.deepEqual(connections.slice(-2), [['drop', 1], ['add', 1]])
  remove(2)
  next(500)
  assert.equal(hub.devices.size, 3)
  two.close()
  next(500)
  assert.equal(hub.devices.size, 2)
  assert.equal(hub.players[0], other)
  assert.equal(hub.players[1], null)
  const current = hub.players[2]
  one.close()
  next(350)
  assert.equal(sources.outputToken(hub.players[2].token), 3)
  assert.notEqual(hub.players[2], current)
  assert.equal(hub.players[0], other)
  assert.equal(hub.players[1], null)
  remove(3)
  assert.equal(hub.players[2], null)
})

test('PAD-05 removing an unseen OS duplicate recalculates counts even if every survivor is visible', () => {
  const { hub, next, add, remove, direct } = setup()
  const one = direct()
  one.input(1, rest)
  add(1)
  add(2)
  next(350)
  assert.equal(hub.devices.size, 2)
  remove(2)
  next(350)
  assert.equal(hub.devices.size, 1)
  assert.ok(!hub.players[0].motor)
  remove(1)
  one.close()
  next(350)
  assert.equal(hub.devices.size, 0)
})

test('PAD-05 fallback restores current power, never replays a held press or transfers an output handle', async () => {
  const { hub, sources, actions, next, event, add, direct, output } = setup()
  add(1)
  next(350)
  const initial = hub.players[0]
  hub.pulse(0, initial.token, 'cover')
  assert.equal(output[0][0], 1)
  const raw = direct()
  raw.input(1, rest)
  assert.deepEqual(output[1], [1, 0, 0, 0])
  assert.equal(sources.outputToken(initial.token), undefined)
  event('state 1 1 0 0 0 0 0 0')
  event('power 1 1 44')
  assert.equal(hub.players[0].power, undefined)
  raw.close()
  next(349)
  assert.equal(hub.devices.size, 0)
  next(1)
  const fallback = hub.players[0]
  assert.deepEqual(fallback.power, { status: 1, percent: 44 })
  assert.equal(actions.length, 0)
  assert.equal(hub.frames()[0].buttons[0], 0)
  event('state 1 0 0 0 0 0 0 0')
  event('state 1 1 0 0 0 0 0 0')
  assert.deepEqual(actions, [['select', 0, fallback.token]])
  hub.context({ active: true, playing: true, count: 1, usingPad: true, panel: 'playing', haptics: false })
  assert.equal(await hub.rumble({ index: 0, id: initial.motor.device.id,
    effect: { duration: 15, startDelay: 0, strongMagnitude: 1, weakMagnitude: 0 } }), false)
  assert.equal(output.length, 2)
})

test('PAD-05 empty filters, unrecognized endpoints, added profiles and closed channels never match', () => {
  const { profiles, hub, next, sources, direct, add } = setup()
  const empty = new InputSources(new Profiles(), () => assert.fail())
  assert.equal(empty.open(pad.device), undefined)
  for (const field of Object.keys(pad.device)) {
    assert.equal(sources.open({ ...pad.device, [field]: null }), undefined)
  }
  const changed = { ...pad.device, vendorID: 7 }
  profiles.addPersonal({ ...pad, id: 'demo.new', device: changed, matches: [] })
  assert.equal(sources.open(changed), undefined)
  for (const key of [-1, 65, 'path', null, {}, 1.5]) assert.equal(direct(key), undefined)
  const readers = Array.from({ length: 16 }, () => direct())
  assert.equal(direct(), undefined)
  readers[0].close()
  assert.ok(direct())
  add(1)
  sources.close()
  next(500)
  assert.equal(hub.devices.size, 0)
  assert.equal(readers[1].input(1, flip), false)
  assert.equal(direct(), undefined)
  assert.equal(sources.outputToken(1), undefined)
})

test('PAD-05 unsafe alias text cannot escape the public frame label constraints', () => {
  for (const vendor of ['Path/alias', 'Folder\\Pad', '🎮'.repeat(120)]) {
    const { hub, next, add } = setup({ ...pad, matches: [{ vendor }] })
    add(1)
    next(350)
    assert.equal(hub.players[0].id, pad.name)
  }
})
