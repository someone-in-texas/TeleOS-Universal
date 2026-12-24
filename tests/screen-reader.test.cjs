'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { screenReaderEnabled } = require('../src/host/linux-desktop.cjs')

const address = 'unix:path=/run/user/1000/bus'
const env = { DBUS_SESSION_BUS_ADDRESS: address, PATH: 'other', LD_PRELOAD: 'unrelated', HOME: 'unused' }
const available = () => true
const yes = { status: 0, stdout: '(<true>,)\n' }

test('HOME-05 Linux reads only the session screen reader status before starting Chromium', () => {
  let invocation
  const query = (...args) => { invocation = args; return yes }
  const calls = []
  assert.ok(screenReaderEnabled({ env, available: file => { calls.push(file); return true }, query }))
  assert.deepEqual(calls, ['/usr/bin/gdbus'])
  assert.deepEqual(invocation, ['/usr/bin/gdbus', [
    'call', '--session', '--dest', 'org.a11y.Bus', '--object-path', '/org/a11y/bus',
    '--method', 'org.freedesktop.DBus.Properties.Get', 'org.a11y.Status', 'ScreenReaderEnabled'
  ], { env: { DBUS_SESSION_BUS_ADDRESS: address, LC_ALL: 'C' }, cwd: '/', encoding: 'utf8',
    timeout: 350, killSignal: 'SIGKILL', maxBuffer: 256, stdio: ['ignore', 'pipe', 'ignore'] }])
  for (const key of ['path', 'abstract']) {
    const bus = 'unix:' + key + '=/tmp/dbus-QVf97p,guid=' + 'a'.repeat(32)
    assert.ok(screenReaderEnabled({ env: { DBUS_SESSION_BUS_ADDRESS: bus }, available, query }))
    assert.equal(invocation[2].env.DBUS_SESSION_BUS_ADDRESS, bus)
  }
})

test('HOME-05 skip unavailable or non-local Linux session services and ignore uncertain replies', () => {
  let calls = 0
  const query = () => { calls++; return yes }
  for (const bus of [undefined, '', 'tcp:host=localhost,port=2', 'autolaunch:', 'unix:path=relative',
    'unixexec:path=/example', address + ';other', address + ',guid=bad', address + '\n', address + 'a'.repeat(512)]) {
    assert.equal(screenReaderEnabled({ env: { DBUS_SESSION_BUS_ADDRESS: bus }, available, query }), false)
  }
  assert.equal(screenReaderEnabled({ env, available: () => false, query }), false)
  assert.equal(calls, 0)
  for (const result of [{ status: null }, { ...yes, status: 1 }, { ...yes, signal: 'SIGKILL' },
    { ...yes, error: new Error('timeout') }, { status: 0, stdout: '(<false>,)\n' },
    { status: 0, stdout: 'noise\n(<true>,)\n' }, { status: 0, stdout: 'true' }]) {
    assert.equal(screenReaderEnabled({ env, available, query: () => result }), false)
  }
  assert.equal(screenReaderEnabled({ env, available, query: () => { throw new Error('gone') } }), false)
})

test('HOME-05 reserve the screen reader override for a Linux interactive console', () => {
  for (const flags of [[], ['--smoke', '--console'], ['--play'], ['--console', '--screen-reader']]) {
    const result = spawnSync(process.execPath, [require.resolve('../tools/run.cjs'), '--screen-reader', ...flags, 'no-host'],
      { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage: node tools\/run/)
  }
})
