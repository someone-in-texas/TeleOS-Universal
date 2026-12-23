'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const { PadService, environment } = require('../src/input/service.cjs')
const { prepare, verify } = require('./pads.cjs')
const { scratch } = require('./scratch.cjs')
const { host } = require('./targets.cjs')

async function check(profile, id) {
  const config = prepare('virtual', id, profile)
  assert.throws(() => verify('devices', id))
  // Only a virtual binary reaches these malformed input checks.
  for (const input of ['attach 1 2\n', 'set -1\n', 'x\n', 'detach 2147483648\n',
    'rumble 1 1 1 0 0\n', 'rumble 1 1 1 1 5001\n', 'attach 2 0\0\n', '0'.repeat(512)]) {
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
  console.log(host().id, 'SDL', config.version, 'virtual gamepads, input, rumble and reconnect passed')
}

const profile = fs.mkdtempSync(path.join(scratch().temp, 'virtual-'))
check(profile, process.argv[2]).finally(() => {
  fs.rmSync(profile, { recursive: true, maxRetries: 3, retryDelay: 100 })
}).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
