'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const { PadService, environment } = require('../src/input/service.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { prepare, verify } = require('./pads.cjs')
const { scratch } = require('./scratch.cjs')
const { host } = require('./targets.cjs')

async function check(profile, id) {
  const config = prepare('virtual', id, profile)
  assert.throws(() => verify('devices', id))
  const listing = require('./controller-list.cjs').identities(config)
  assert.equal(listing[0], 'SDL gamepads (1)')
  assert.ok(listing.includes('<match vendor="TeleOS Test Controller"/>'))
  assert.ok(listing.includes('HID gamepads and joysticks (2)'))
  assert.ok(listing.includes('<device product="Demo &quot;Pad&quot; &amp; &lt;Stick&gt;" vendorID="0xf00d" ' +
    'productID="0x0007" transport="USB" usage="gamepad"/>'))
  assert.ok(listing.at(-1).startsWith('Practice Stick · f00d:0007 · joystick · Confirm Bluetooth'))
  assert.doesNotMatch(listing.join('\n'), /keyboard/i)
  require('./check-reports.cjs').checkReports(config, profile)
  await require('./check-reports.cjs').checkHandoff(config)
  // Only a virtual binary reaches these malformed input checks.
  const invalid = ['attach 1 2\n', 'set -1\n', 'x\n', 'detach 2147483648\n',
    'rumble 1 1 1 0 0\n', 'rumble 1 1 1 1 5001\n', 'attach 2 0\0\n', '0'.repeat(512),
    'v 506164\n', 'begin\n']
  for (const input of ['attach 1 0\n', 'v 0\n', 'c 0a\n', 'v 00\n', 'v 0g\n', 'v \n', 'c 45\n'.repeat(257),
    'c ' + '24'.repeat(481) + '\n', ...invalid.map(line => 'begin\n' + line)]) {
    const result = spawnSync(config.binary, ['--virtual'], {
      cwd: profile, env: environment(profile), input, timeout: 3000, windowsHide: true
    })
    assert.equal(result.status, 3)
  }

  const events = []
  let failed = false
  const service = new PadService(config, e => events.push(e), () => { failed = true })
  async function next(kind) {
    for (let i = 0; i < 300 && !failed && !events.length; i++) await wait(5)
    const event = events.shift()
    assert.equal(event?.kind, kind)
    return event
  }
  try {
    assert.equal(await service.started, true)
    for (let i = 1; i <= 5; i++) service.simulate('attach', i, { switchLayout: i === 2 })
    service.simulate('set', 1, { mask: 0xffff, axes: [-32768, 0, 1, 32767, -32768, 32767] })
    service.simulate('set', 1)
    for (let i = 1; i <= 5; i++) {
      assert.deepEqual(await next('add'), { kind: 'add', token: i, key: i, switchLayout: i === 2, rumble: true })
      assert.deepEqual((await next('state')).frame.buttons, Array(16).fill(0))
      const power = await next('power')
      assert.equal(power.percent, -1)
      assert.equal(power.status, 0)
    }
    const pressed = (await next('state')).frame
    assert.deepEqual(pressed.axes, [-1, 0, 0, 1])
    assert.deepEqual(pressed.buttons, Array.from({ length: 16 }, (_, i) => Number(i !== 6)))
    assert.ok(pressed.home && pressed.capture)
    assert.ok((await next('state')).frame.buttons.every(n => !n))
    assert.equal(await service.rumble(2, 6000, 5000, 35), true)
    assert.deepEqual(await next('motor'), { kind: 'motor', key: 2, low: 6000, high: 5000 })
    assert.deepEqual(await next('motor'), { kind: 'motor', key: 2, low: 0, high: 0 })
    service.simulate('detach', 2)
    service.simulate('attach', 2, { switchLayout: true })
    assert.equal((await next('drop')).token, 2)
    assert.deepEqual(await next('add'), { kind: 'add', token: 6, key: 2, switchLayout: true, rumble: true })
    assert.equal(await service.rumble(2, 1, 1, 10), false)
    assert.equal(failed, false)
  } finally {
    assert.equal(await service.close(), true)
  }

  // Test the last alias in a full table and force many partial pipe reads.
  const aliases = Array.from({ length: 255 }, (_, i) => ({ vendor: '🎮'.repeat(117) + i }))
  const profiles = new Profiles()
  profiles.addPersonal({ driver: 'gamecontroller', id: 'example.stick', name: 'Local Stick', version: '1.0',
    layout: 'switch', matches: [...aliases, { vendor: 'TeleOS Test Controller' }], axes: { leftX: '-leftX' } })
  events.length = 0
  const mapped = new PadService({ ...config, profiles }, e => events.push(e), () => { failed = true })
  try {
    assert.equal(await mapped.started, true)
    mapped.simulate('attach', 1)
    const pad = await next('add')
    assert.equal(pad.profile?.gamepadID, 'Local Stick')
    assert.equal(pad.profile.switchLayout, true)
    assert.equal(pad.switchLayout, false)
    const hub = new ControllerHub({ action(action, index, token) {
      assert.equal(action, 'select')
      hub.beginConsent(index, token, () => true)
    } }, () => now)
    let now = 0
    hub.context({ active: true, playing: false, count: 4, panel: 'listing' })
    hub.event(pad)
    hub.event(await next('state'))
    await next('power')
    mapped.simulate('set', 1, { axes: [32767, 0, 0, 0, -32768, -32768] })
    assert.deepEqual(pad.profile.map((await next('state')).frame).axes, [-1, 0, 0, 0])
    const use = async mask => {
      mapped.simulate('set', 1, { mask })
      hub.event(await next('state'))
    }
    // The profile puts confirm on the east button. Check a complete
    // simulated decision and a second one interrupted by a hot swap.
    for (const interrupt of [false, true]) {
      await use(2)
      const prompt = hub.consent
      prompt.presented()
      await use(0)
      now += 220
      hub.tick()
      await use(1 << 14)
      await use(0)
      await use(2)
      await use(0)
      assert.equal(prompt.phase, 'checking')
      if (!interrupt) assert.equal(prompt.consume(), true)
    }
    const pending = hub.consent
    mapped.simulate('detach', 1)
    mapped.simulate('attach', 1)
    hub.event(await next('drop'))
    const reconnected = await next('add')
    assert.equal(reconnected.profile, pad.profile)
    hub.event(reconnected)
    assert.equal(pending.consume(), false)
    assert.equal(pending.phase, 'canceled')
    assert.equal(failed, false)
  } finally {
    assert.equal(await mapped.close(), true)
  }
  console.log(host().id, 'SDL', config.version, 'virtual gamepads, USB and Switch reports, profiles, consent, rumble and reconnect passed')
}

const profile = fs.mkdtempSync(path.join(scratch().temp, 'virtual-'))
check(profile, process.argv[2]).finally(() => {
  fs.rmSync(profile, { recursive: true, maxRetries: 3, retryDelay: 100 })
}).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
