'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { python } = require('./build-command.cjs')
const { verify } = require('../tools/pads.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { Protocol, rawFrame, simulate, vibration } = require('../src/input/protocol.cjs')
const { PadService, environment } = require('../src/input/service.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const lock = require('../reference/sdl.json')

const header = 'ready 2 virtual ' + lock.version + ' 0'
function input(protocol, text) {
  const events = []
  protocol.read(Buffer.from(text), e => events.push(e))
  return events
}

test('PAD-05 helper rejects wrong initialization, partial and oversized lines, device identity and stale input', () => {
  function ready() {
    const protocol = new Protocol('virtual', lock.version)
    assert.deepEqual(input(protocol, 'read'), [])
    assert.deepEqual(input(protocol, header.slice(4) + '\n'), [{ kind: 'ready' }])
    return protocol
  }
  assert.throws(() => input(new Protocol('devices', lock.version), header + '\n'))
  assert.throws(() => input(new Protocol('virtual', '0.0.0'), header + '\n'))
  for (const text of ['\n', 'a'.repeat(128), 'state\0', 'add 1 0 2 0 0\n', 'add 0 0 0 0 0\n',
    'add 1 0 0 0 1\n', 'add 1 0 0 0 -1\n', 'add 1 0 0 0\n',
    'add 3 0 0 1 address\n', 'power 1 0 -1\n', 'state 1 0 0 0 0 0 0 0\n', 'motor 1 -1 5\n',
    'ack 5 6 2\n', 'add 2147483648 1 1 1 0\n', 'add 1 2 3 4 0\n', 'drop 6\n', 'ready 2\n']) {
    assert.throws(() => input(ready(), text))
  }
  const protocol = ready()
  const events = input(protocol, 'add 4 3 1 0 0\npower 4 3 64\ndrop 4\n')
  assert.deepEqual(events, [{ kind: 'add', token: 4, key: 3, switchLayout: true, rumble: false },
    { kind: 'power', token: 4, status: 3, percent: 64 }, { kind: 'drop', token: 4 }])
  assert.throws(() => input(protocol, 'add 4 3 1 0 0\n'))
  const real = new Protocol('devices', lock.version)
  input(real, header.replace('virtual', 'devices') + '\n')
  assert.throws(() => input(real, 'motor 1 100 200\n'))
})

test('PAD-01 SDL aliases are opaque, immutable per helper and supply only input mapping', () => {
  const pad = { name: 'Test', id: 'example.test', driver: 'hid', version: '1.0', layout: 'switch',
    device: { vendorID: 1, productID: 2, product: 'Test', transport: 'USB', usage: 'gamepad' },
    report: { id: 0, bytes: 1, fields: [{ kind: 'button', name: 'east', byte: 0, bit: 0 }] },
    matches: [{ category: 'Test pad' }, { vendor: 'á!' }] }
  const registry = new Profiles([pad])
  const stream = () => new Protocol('virtual', lock.version, registry)
  assert.throws(() => input(stream(), header + '\n'))
  const protocol = stream()
  assert.equal(protocol.configuration, 'v c3a121\nc 5465737420706164\nbegin\n')
  registry.addPersonal({ name: 'Later', id: 'example.later', version: '2', driver: 'gamecontroller',
    layout: 'standard', matches: [{ vendor: 'Later' }] })
  input(protocol, header.slice(0, -1) + '2\n')
  const [a, b] = input(protocol, 'add 1 1 0 0 2\nadd 2 2 0 0 1\n')
  assert.deepEqual(Object.keys(a.profile).sort(), ['gamepadID', 'map', 'switchLayout'])
  assert.equal(a.profile.gamepadID, 'Test pad')
  assert.equal(b.profile.gamepadID, 'á!')
  assert.equal(a.profile.switchLayout, true)
  assert.equal(b.rumble, false)
  assert.throws(() => input(protocol, 'add 3 0 0 0 3\n'))
  registry.addPersonal({ name: 'Long', id: 'example.long', version: '2', driver: 'gamecontroller',
    layout: 'standard', matches: Array.from({ length: 254 }, (_, i) => ({ vendor: 'Pad ' + i })) })
  assert.throws(stream, /256/)
})

test('PAD-05 SDL positions, triggers and reserved bits stay separate', () => {
  const axes = [0, 300, -32768, 32767, 0, 0]
  for (const [bit, index] of [0, 1, 2, 3, 8, -1, 9, 10, 11, 4, 5, 12, 13, 14, 15, -1].entries()) {
    const sample = rawFrame(1 << bit, axes)
    assert.equal(sample.home, bit === 5)
    assert.equal(sample.capture, bit === 15)
    assert.deepEqual(sample.axes, [0, 0, -1, 1])
    assert.deepEqual(sample.buttons, Array.from({ length: 16 }, (_, i) => Number(i === index)))
  }
  assert.deepEqual(rawFrame(0, [0, 0, 0, 0, 16384, 32767]).buttons.slice(6, 8), [16384 / 32767, 1])
  for (const bad of [[1, 2], [0, 0, 0, 0, -1, 0], [32768, 0, 0, 0, 0, 0]]) {
    assert.throws(() => rawFrame(0, bad))
  }
})

test('PAD-17 output is a bounded device command with no path or string interpolation', () => {
  assert.equal(vibration(1, 2, 65535, 0, 5000), 'rumble 1 2 65535 0 5000\n')
  assert.equal(vibration(1, 3, 0, 0, 0), 'rumble 1 3 0 0 0\n')
  assert.equal(simulate('attach', 1), 'attach 1 0\n')
  assert.equal(simulate('set', 2), 'set 2 0 0 0 0 0 -32768 -32768\n')
  assert.equal(simulate('detach', 2), 'detach 2\n')
  for (const args of [[0, 2, 3, 4, 5], ['1\n', 1, 2, 3, 4], [1, 0, 0, 0, 0],
    [1, 1, -1, 0, 5], [1, 1, 1, 1, 0], [1, 1, 0, 0, 5001]]) {
    assert.throws(() => vibration(...args))
  }
  assert.throws(() => simulate('set', 17))
  assert.throws(() => simulate('set', 3, { mask: '\n' }))
  assert.throws(() => simulate('set', 1, { axes: Array(6) }))
  assert.throws(() => simulate('run', 1))
  const env = environment('probe')
  assert.equal(env.HOME, 'probe')
  assert.equal(env.SDL3_DYNAMIC_API, undefined)
  assert.equal(env.PATH, undefined)
  assert.equal(env.SteamVirtualGamepadInfo, undefined)
})

test('PAD-08 Linux hotplug falls back separately for live joystick and HID streams without udev', () => {
  const joystick = 'SDL_JOYSTICK_DISABLE_UDEV'
  const hid = 'SDL_HIDAPI_UDEV'
  const before = [process.env[joystick], process.env[hid]]
  const defaults = [undefined, undefined]
  const hints = env => [env[joystick], env[hid]]
  const denied = () => { throw Object.assign(new Error(), { code: 'EACCES' }) }
  const present = () => ({})
  let probes = 0
  const missing = (file, options) => {
    ++probes
    assert.equal(file, '/run/udev')
    assert.deepEqual(options, { throwIfNoEntry: false })
  }
  try {
    process.env[joystick] = '0'
    process.env[hid] = '1'
    for (const flag of ['--devices', '--devices-reports', '--devices-switch']) {
      const fallback = flag === '--devices' ? ['1', undefined] : [undefined, '0']
      assert.deepEqual(hints(environment('probe', flag, 'linux', missing)), fallback)
      for (const stat of [denied, present]) {
        assert.deepEqual(hints(environment('probe', flag, 'linux', stat)), defaults)
      }
      for (const platform of ['win32', 'darwin']) {
        assert.deepEqual(hints(environment('probe', flag, platform, missing)), defaults)
      }
    }
    for (const flag of ['--virtual', '--virtual-reports', '--virtual-switch', '--devices-list', undefined]) {
      assert.deepEqual(hints(environment('probe', flag, 'linux', missing)), defaults)
    }
    assert.equal(probes, 3)
    assert.deepEqual(hints(process.env), ['0', '1'])
  } finally {
    for (const [index, key] of [joystick, hid].entries()) {
      if (before[index] === undefined) delete process.env[key]
      else process.env[key] = before[index]
    }
  }
})

test('PAD-18 ordinary output is throttled before it can prevent an urgent stop', async () => {
  const messages = []
  const service = Object.assign(Object.create(PadService.prototype), {
    stream: { current: new Set([3]) }, next: 100, pending: { size: 64 },
    write: line => messages.push(line), fail() { this.closed = true }
  })
  assert.equal(await service.rumble(3, 128, 256, 100), false)
  assert.equal(await service.rumble(4, 0, 0, 0), false)
  assert.deepEqual(messages, [])
  await service.rumble(3, 0, 0, 0)
  assert.deepEqual(messages, ['rumble 3 102 0 0 0\n'])
  service.write = () => false
  await service.rumble(3, 0, 0, 0)
  assert.equal(service.closed, true)
})

test('native build refuses a damaged archive before invoking a compiler and never searches for helpers', t => {
  const cwd = fs.mkdtempSync(path.join(scratch().temp, 'pad build '))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const root = path.resolve(__dirname, '..')
  for (const name of ['targets.json', 'reference/sdl.json', 'tools/archives.py', 'tools/pads.py',
    'native/pads/main.c', 'native/pads/CMakeLists.txt', 'native/pads/reports.c',
    'native/pads/report_filter.c', 'native/pads/report_filter.h', 'native/pads/identities.c']) {
    fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true })
    fs.copyFileSync(path.join(root, name), path.join(cwd, name))
  }
  const filename = new URL(lock.url).pathname.split('/').at(-1)
  fs.mkdirSync(path.join(cwd, '.local/cache'), { recursive: true })
  fs.writeFileSync(path.join(cwd, '.local/cache', filename), 'invalid archive')
  const invalid = python('tools/pads.py', ['virtual'], { cwd })
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /wrong SDL archive/)
  assert.deepEqual(fs.readdirSync(path.join(cwd, 'out')), [])
  for (const name of ['teleos-pad', '../..', '0'.repeat(65), '0'.repeat(64)]) {
    assert.throws(() => verify('virtual', name, cwd))
  }
})
