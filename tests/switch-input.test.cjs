'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { Profiles } = require('../src/input/profiles.cjs')
const { InputSources } = require('../src/input/sources.cjs')
const { ReportProtocol } = require('../src/input/report-service.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { frame } = require('../src/input/frames.cjs')
const { Motor } = require('../src/input/motor.cjs')
const { SwitchPackets } = require('../src/input/switch-output.cjs')
const { listenSwitch, outputProfile, switchProfile } = require('../src/input/switch.cjs')
const { sample, full, reply } = require('../src/checks/switch.cjs')

const pro = sample(true), hori = sample(false)
const layout = pro.descriptor.toString('hex')
const header = 'switch-pro 1 virtual 3.4.22\n'
const open = 'open 1 1 ' + layout + '\n'
const simple = '3f0000080080008000800080'
const packet = (value, id = 1) => 'input ' + id + ' ' + value + '\n'

function setup() {
  const profiles = new Profiles([pro.profile, hori.profile])
  const hub = new ControllerHub({ output: assert.fail })
  hub.context({ active: true, count: 4, playing: true, panel: 'playing' })
  const events = []
  const sources = new InputSources(profiles, event => {
    events.push(event)
    hub.event(event)
  }, undefined, profiles.entries)
  const connect = mapping => {
    const stream = new ReportProtocol('virtual', '3.4.22', mapping, sources)
    const send = line => stream.read(Buffer.from(line), event => events.push(event))
    return { stream, send }
  }
  return { hub, events, sources, profiles, connect, ...connect(profiles.entries[0]) }
}

test('PAD-06 direct input requires the explicit development controller option', () => {
  const run = require.resolve('../tools/run.cjs')
  for (const args of [[], ['--console'], ['--console', '--smoke'], ['--play', '--smoke'],
    ['--console', '--profile', 'minimal'], ['--console', '--bundle', 'official']]) {
    const result = spawnSync(process.execPath, [run, ...args, '--switch-input'],
      { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage:|without native helpers|no helpers/)
  }
})

test('PAD-06 the SDL Bluetooth reader requires the selected bundled object and all descriptor bytes', () => {
  const { profiles, sources, connect, stream, send } = setup()
  const [mapping, other] = profiles.entries
  assert.equal(stream.flag, '--virtual-switch')
  assert.equal(stream.configuration, 'switch-pro\n')
  assert.equal(connect(other).stream.configuration, 'horipad\n')
  assert.throws(() => connect({ ...mapping }))
  assert.throws(() => connect(pro.profiles.entries[0]))
  assert.throws(() => new ReportProtocol('virtual', 'test', other,
    new InputSources(profiles, assert.fail, undefined, [mapping])))
  assert.equal(listenSwitch(profiles, { ...mapping }, pro.descriptor), undefined)
  assert.equal(listenSwitch(profiles, mapping, pro.descriptor.subarray(1)), undefined)
  for (let i = 0; i < pro.descriptor.length; i++) {
    const altered = Buffer.from(pro.descriptor)
    altered[i] ^= 1
    assert.equal(sources.listen(mapping, altered, 1), undefined)
  }
  send(header + open)
  stream.close()
  sources.close()
  assert.throws(() => connect(mapping))
})

test('PAD-06 read only simple and masked full controls, never create an output link', () => {
  const { send, events, hub, profiles, stream } = setup()
  for (const character of header + open) send(character)
  assert.deepEqual(events, [{ kind: 'ready' }])
  send(packet(simple) + packet(simple))
  assert.deepEqual(events.map(e => e.kind), ['ready', 'add', 'state'])
  const player = hub.players[0]
  assert.equal(switchProfile(player.wireless), profiles.entries[0])
  assert.equal(outputProfile(player.wireless), undefined)
  assert.equal(player.link, undefined)
  assert.equal(player.motor, null)
  assert.equal(player.wireless.read(reply(0x31, 0xb0)), undefined)
  assert.throws(() => new SwitchPackets(player.wireless), /Unverified/)
  assert.throws(() => new Motor(assert.fail, player.wireless), /direct motor/)
  const pressed = full([3482, 614], [2048, 2048], 32)
  pressed[3] = 4
  send(packet(pressed.toString('hex')))
  const value = frame(0, hub.frames()[0])
  assert.ok(value.switchLayout && !value.verifiedHoripad && !value.rumble)
  assert.equal(value.buttons[0], 1)
  assert.deepEqual(value.axes, [1, 1, 0, 0])
  assert.deepEqual(hub.describe()[0].power, { status: 1, bars: 1 })
  assert.doesNotMatch(JSON.stringify(value), /wireless|report|descriptor|address|serial|power/i)
  stream.close()
  assert.equal(hub.devices.size, 0)
  assert.throws(() => send(packet(simple)))
})

test('PAD-05 loss of one reader restores its OS alias without moving the other player', () => {
  let now = 0
  const profiles = new Profiles([pro.profile, hori.profile])
  const hub = new ControllerHub({ output: assert.fail }, () => now)
  const sources = new InputSources(profiles, event => hub.event(event), () => now, profiles.entries)
  const [first, second] = profiles.entries
  const proWire = new ReportProtocol('virtual', '3.4.22', first, sources)
  const horiWire = new ReportProtocol('virtual', '3.4.22', second, sources)
  sources.system({ kind: 'add', token: 1, key: 3, fallback: first.id, rumble: true })
  proWire.read(Buffer.from(header + open), () => {})
  now = 350
  sources.tick()
  const alias = hub.players[0]
  assert.ok(alias.motor)
  horiWire.read(Buffer.from('horipad 1 virtual 3.4.22\n' + open + packet(simple)), () => {})
  const unchanged = hub.players[1]
  proWire.read(Buffer.from(packet(simple)), assert.fail)
  assert.equal(hub.players[0].motor, null)
  assert.equal(sources.outputToken(alias.token), undefined)
  proWire.close()
  now = 699
  sources.tick()
  assert.equal(hub.players[0], null)
  now++
  sources.tick()
  assert.ok(hub.players[0].motor)
  assert.equal(sources.outputToken(hub.players[0].token), 1)
  assert.equal(hub.players[1], unchanged)
  assert.ok(frame(1, hub.frames()[1]).verifiedHoripad)
  sources.close()
  horiWire.close()
  assert.equal(hub.devices.size, 0)
})

test('PAD-08 independent readers with the same path index remember different players', () => {
  const { connect, profiles, hub, send } = setup()
  const other = connect(profiles.entries[1])
  send(header + open + packet(simple))
  other.send('horipad 1 virtual 3.4.22\n' + open + packet(simple))
  assert.equal(hub.devices.size, 2)
  const old = hub.players.map(p => p?.token)
  assert.ok(frame(1, hub.frames()[1]).verifiedHoripad)
  send('close 1\n')
  other.send('close 1\n')
  const again = 'open 2 1 ' + layout + '\n' + packet(simple, 2)
  other.send(again)
  assert.equal(hub.players[0], null)
  assert.ok(frame(1, hub.frames()[1]).verifiedHoripad)
  send(again)
  assert.ok(!frame(0, hub.frames()[0]).verifiedHoripad)
  for (const i of [0, 1]) assert.notEqual(old[i], hub.players[i].token)
})

test('PAD-06 reject mixed protocols, stale handles, extra data and status replies', () => {
  for (const bad of ['reports', 'horipad', 'switch-pro 1 devices']) {
    assert.throws(() => setup().send(header.replace('switch-pro', bad)))
  }
  for (const bad of ['open 1 1\n', 'open 1 1 ' + layout + '00\n', 'open 1 1 ' + layout + ' extra\n',
    'open 1 1 ' + layout.toUpperCase() + '\n', 'open 1 1 00' + layout.slice(2) + '\n',
    'input 1 ' + simple + '\n', open + 'close 1\n' + packet(simple), open + packet(simple, 2),
    open + 'close 1 ' + layout + '\n', open + packet(simple + ' 0'), open + packet(simple + '00'),
    open + packet(simple.slice(2)), open + packet(reply(0x31).toString('hex')),
    open + packet('3001' + '00'.repeat(47)), open + packet('30' + '00'.repeat(47) + '01')]) {
    const { send, events } = setup()
    assert.throws(() => send(header + bad))
    assert.deepEqual(events, [{ kind: 'ready' }])
  }
})
