'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { InputSources } = require('../src/input/sources.cjs')
const { usbProfile } = require('../src/input/usb.cjs')
const { ReportProtocol } = require('../src/input/report-service.cjs')

const xml = readFileSync(join(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml'), 'utf8')
const pad = personalProfile(Buffer.from(xml))
const entry = (...profiles) => ({ profiles, inputProfiles: new Profiles(profiles) })
const header = 'reports 1 virtual 3.4.22\n'

function setup() {
  const home = entry(pad)
  const events = []
  const emit = event => events.push(event)
  const sources = new InputSources(home.inputProfiles, emit)
  const selected = usbProfile(home, pad.manifest)
  const wire = new ReportProtocol('virtual', '3.4.22', selected, sources)
  const send = data => wire.read(Buffer.from(data), emit)
  return { send, wire, events }
}

test('PAD-04 one explicit manifest selects only an eligible, installed input-only USB mapping', () => {
  const home = entry(pad)
  assert.equal(usbProfile(home, pad.manifest), home.inputProfiles.direct(pad.device))
  for (const key of [null, '', pad.id, pad.manifest.toUpperCase(), 'f'.repeat(64), '../Pad', pad.manifest + ' ']) {
    assert.throws(() => usbProfile(home, key))
  }
  const revised = personalProfile(Buffer.from(xml.replace('Test Pad', 'Edited Pad')))
  assert.throws(() => usbProfile(entry(revised), pad.manifest))
  assert.equal(usbProfile(entry(revised), revised.manifest).name, 'Edited Pad')
  assert.throws(() => usbProfile({ ...home, profiles: [pad, pad] }, pad.manifest))
  assert.throws(() => usbProfile({ ...home, inputProfiles: new Profiles() }, pad.manifest))
  for (const patch of [{ minimum: '500.0.0' }, { device: { ...pad.device, productID: 0 } },
    { device: { ...pad.device, transport: 'Bluetooth' } }, { device: { ...pad.device, transport: 'Bluetooth Low Energy' } }]) {
    assert.throws(() => usbProfile(entry({ ...pad, ...patch }), pad.manifest))
  }
})

test('PAD-04 USB protocol handles partial pipe reads, de-duplicates identical frames and closes every endpoint', () => {
  const { send, wire, events } = setup()
  assert.equal(wire.configuration, 'usb f00d123405010004' + Buffer.from('Example Test Pad').toString('hex') + '\n')
  const text = header + 'open 1 3\ninput 1 01000880\ninput 1 01000880\ninput 1 010708ff\n' +
    'open 2 4\ninput 2 01000880\nclose 2\n'
  for (const character of text) send(character)
  assert.deepEqual(events.map(item => item.kind), ['ready', 'add', 'state', 'state', 'add', 'state', 'drop'])
  const first = events[1].token
  assert.equal(events[1].rumble, false)
  assert.equal(events[3].token, first)
  assert.notEqual(events[4].token, first)
  assert.equal(events[3].frame.capture, true)
  assert.equal(events[3].frame.home, true)
  assert.equal(events[3].frame.buttons[0], 1)
  assert.equal(events[3].frame.axes[0], 1)
  wire.close()
  wire.close()
  assert.deepEqual(events.at(-1), { kind: 'drop', token: first })
  assert.throws(() => send('open 3 3\n'))
})

test('PAD-05 malformed USB identity, unexpected report data and retired tokens are rejected', () => {
  for (const bad of [header.replace('virtual', 'devices'), header.replace('3.4.22', '3.5.0'), 'open 1 2\n']) {
    assert.throws(() => setup().send(bad))
  }
  for (const bad of ['\0', 'open 1 1\n', 'open 2 1\n', 'open 2 0\n', 'open 2 65\n', 'open 2 /dev/pad\n',
    'input 2 01000880\n', 'input 1 010008\n', 'input 1 0100088000\n', 'input 1 02000880\n', 'close 1 1\n',
    'close 1\nclose 1\n', 'close 1\nopen 1 2\n', 'input 1 0100088g\n', 'ack 1 1 1\n', 'input 1 ' + 'a'.repeat(1042)]) {
    const { send, events } = setup()
    send(header + 'open 1 1\n')
    assert.throws(() => send(bad))
    assert.deepEqual(events, [{ kind: 'ready' }])
  }
})

test('PAD-05 smoke and ordinary launches cannot enable USB reports without the selected device helper', () => {
  const run = require.resolve('../tools/run.cjs')
  for (const args of [[], ['--console'], ['--console', '--smoke'], ['--play', '--smoke']]) {
    const result = spawnSync(process.execPath, [run, ...args, '--usb-profile', pad.manifest],
      { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage:/)
  }
})
