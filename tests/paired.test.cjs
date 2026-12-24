'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { classic, PairedControllers } = require('../src/input/paired.cjs')

const connected = { key: 'private-1', name: 'Arcade Stick', connected: true, classOfDevice: 0x2504, paired: true }
const idle = { key: 'private-2', name: 'Cloud Pad', connected: false, classOfDevice: 0x0508, paired: true }

function setup(t) {
  const changes = [], waits = [], searches = [], messages = [], jobs = new Set()
  const controllers = { key: 'controllers' }
  const panel = { key: 'paired' }
  let now = 0
  const tick = ms => {
    now += ms
    for (const job of jobs) if (now >= job.at) {
      jobs.delete(job)
      job.fn()
    }
  }
  const clock = {
    now: () => now,
    after: (ms, fn) => { const job = { at: now + ms, fn }; jobs.add(job); return job },
    cancel: job => jobs.delete(job),
    wait(ms) { waits.push(ms); tick(ms) }
  }
  const state = { devices: [{ ...connected }, { ...idle }], seat: 1, settings: 0 }
  const adapter = {
    list: () => state.devices,
    change(expected) {
      const pad = state.devices.find(item => item.key === expected.key)
      changes.push(expected)
      pad.connected = !pad.connected
      return true
    },
    search: signal => new Promise(resolve => {
      searches.push({ resolve, signal })
      signal.addEventListener('abort', resolve, { once: true })
    }),
    settings() { state.settings++; return true },
    seat(key) { if (key === connected.key) return state.seat },
    remove() { assert.fail('No unpairing') },
    radio() { assert.fail('No radio changes') }
  }
  const pads = new PairedControllers(adapter, () => messages.push(pads.message), clock)
  t.after(() => { pads.close(); assert.equal(jobs.size, 0) })
  return { pads, controllers, panel, changes, searches, waits, messages, state, adapter, tick }
}

test('PAD-11 match only paired Classic peripheral joysticks and gamepads', () => {
  for (let code = 0; code < 8192; code++) {
    const accepted = code >= 0x504 && code < 0x50c
    for (const service of [0, 0xffe000]) {
      assert.equal(classic({ ...connected, classOfDevice: service | code }), accepted)
    }
  }
  for (const change of [{ paired: false }, { paired: 'yes' }, { connected: 1 },
    ...[-1, 0x1000504, 0x0504 + .5, '1284', null].map(classOfDevice => ({ classOfDevice }))]) {
    assert.equal(classic({ ...connected, ...change }), false)
  }
  assert.equal(classic(null), false)
})

test('PAD-11 search ends on connection, stop, completion, timeout, panel change or close', async t => {
  const { pads, controllers, panel, searches, tick } = setup(t)
  await pads.discover()
  assert.equal(searches.length, 0)
  pads.sync(controllers)
  const first = pads.discover(true)
  await pads.discover(true)
  assert.equal(searches.length, 1)
  tick(24999)
  assert.equal(pads.scanning, true)
  tick(1)
  await first
  assert.equal(pads.scanning, false)
  assert.equal(searches[0].signal.aborted, true)
  assert.match(pads.message, /finished/)
  for (const action of ['stop', 'done', 'panel', 'connection', 'closed']) {
    pads.sync(controllers)
    const job = pads.discover()
    assert.equal(pads.scanning, true)
    if (action === 'stop') await pads.discover()
    if (action === 'done') searches.at(-1).resolve()
    if (action === 'panel') pads.sync(panel)
    if (action === 'connection') pads.connected()
    if (action === 'closed') pads.close()
    await job
    assert.ok(searches.at(-1).signal.aborted)
    assert.equal(pads.busy, false)
    if (action === 'connection') assert.match(pads.message, /connected/)
  }
  pads.sync(controllers)
  await pads.discover()
  assert.equal(searches.length, 6)
})

test('PAD-11 labels follow the current player without exposing a device key or accepting a stale action', async t => {
  const { pads, panel, changes, state, waits } = setup(t)
  state.devices.push({ ...connected, key: 'private-3', name: 'Example\u202e name', connected: false },
    { ...connected, key: 'private-4', name: '01:23:45:67:89:AB' },
    { ...idle, key: 'other', paired: false }, { ...idle, key: 'keyboard', classOfDevice: 0x0544 })
  pads.sync(panel)
  await pads.refresh()
  const rows = pads.rows()
  assert.deepEqual(rows.map(r => r.label), ['Player 2 · Arcade Stick', 'Cloud Pad', 'Example name', 'Game controller'])
  assert.deepEqual(rows.map(r => r.value), ['Disconnect', 'Connect', 'Connect', 'Disconnect'])
  assert.doesNotMatch(JSON.stringify(rows), /private-|01:23|202e|classOfDevice/)
  state.seat = 3
  assert.equal(pads.rows()[0].seat, 3)
  await pads.refresh()
  await pads.refresh(rows[0].key)
  await pads.refresh('private-2')
  assert.deepEqual(changes, [])
  await pads.refresh(pads.rows()[0].key)
  assert.match(pads.message, /Disconnected/)
  assert.equal(pads.rows()[0].seat, undefined)
  await pads.refresh(pads.rows()[1].key)
  assert.match(pads.message, /link connected/)
  assert.deepEqual(waits, [600, 600])
  assert.deepEqual(changes, [connected, idle].map(({ key, connected, classOfDevice }) => ({ key, connected, classOfDevice })))
  pads.sync(null)
  assert.deepEqual(pads.rows(), [])
})

test('PAD-11 recheck identity, pairing, class, current state and result before reporting a change', async t => {
  for (const change of [{ key: 'replaced' }, { name: 'Other' }, { classOfDevice: 0x0508 },
    { connected: false }, { classOfDevice: 0x050c }, { paired: false }]) {
    const { pads, panel, changes, state } = setup(t)
    pads.sync(panel)
    await pads.refresh()
    Object.assign(state.devices[0], change)
    await pads.refresh(pads.rows()[0].key)
    assert.deepEqual(changes, [])
    assert.match(pads.message, /list changed/)
  }
  const { pads, panel, adapter } = setup(t)
  pads.sync(panel)
  await pads.refresh()
  adapter.change = () => true
  await pads.refresh(pads.rows()[0].key)
  assert.match(pads.message, /unchanged/)
  delete adapter.change
  assert.ok(pads.rows().every(row => row.disabled))
  assert.deepEqual(pads.rows().map(row => row.value), ['Connected', 'Paired'])
})

test('PAD-11 stale list replies cannot change another panel, reconnect or change a connection', async t => {
  const { pads, panel, changes, state, adapter, tick } = setup(t)
  pads.sync(panel)
  await pads.refresh()
  let reply, signal
  adapter.list = current => new Promise(resolve => { signal = current; reply = resolve })
  const pending = pads.refresh(pads.rows()[1].key)
  assert.ok(pads.rows().every(row => row.disabled))
  await pads.refresh()
  await pads.openSettings()
  assert.equal(state.settings, 0)
  pads.sync(undefined)
  assert.ok(signal.aborted)
  pads.sync(panel)
  adapter.list = () => []
  await pads.refresh()
  reply(state.devices)
  await pending
  assert.deepEqual(changes, [])
  assert.match(pads.message, /No paired/)
  adapter.list = current => new Promise(resolve => { signal = current; reply = resolve })
  const later = pads.refresh()
  tick(5000)
  assert.ok(signal.aborted)
  reply(state.devices)
  await later
  assert.deepEqual(pads.rows(), [])
  assert.match(pads.message, /timed out/)
  await pads.openSettings()
  assert.equal(state.settings, 1)
})

test('PAD-11 errors and denied permissions clear results without exposing OS details', async t => {
  const { pads, panel, controllers, adapter } = setup(t)
  const denied = () => { throw new Error('private host') }
  pads.sync(panel)
  for (const list of [denied, () => null, () => [connected, connected], () => [null, { ...idle, key: '' }],
    () => Array(129).fill(null), () => Array.from({ length: 33 }, (_, n) => ({ ...idle, key: String(n) }))]) {
    adapter.list = list
    await pads.refresh()
    assert.deepEqual(pads.rows(), [])
    assert.match(pads.message, /permissions/)
    assert.doesNotMatch(pads.message, /private/)
  }
  adapter.settings = adapter.search = denied
  await pads.openSettings()
  assert.match(pads.message, /Open Bluetooth Settings/)
  pads.sync(controllers)
  await pads.discover()
  assert.match(pads.message, /unavailable/)
  await turn()
  assert.equal(pads.busy, false)
})

test('PAD-11 release unresponsive services and hide address-like labels', async t => {
  const { pads, panel, controllers, adapter, state, tick } = setup(t)
  pads.sync(panel)
  state.devices = ['01_23_45_67_89_AB', '0123456789ab', '01:23:\u200b45:67:89:AB', 'pad-3']
    .map((name, i) => ({ ...idle, name, key: 'pad-' + i }))
  await pads.refresh()
  for (const row of pads.rows()) assert.equal(row.label, 'Game controller')
  adapter.settings = adapter.search = adapter.list = () => new Promise(() => {})
  const list = pads.refresh()
  tick(5000)
  await list
  assert.deepEqual(pads.rows(), [])
  assert.match(pads.message, /timed out/)
  const settings = pads.openSettings()
  pads.sync(controllers)
  await settings
  const search = pads.discover()
  tick(25000)
  await search
  assert.match(pads.message, /finished/)
  assert.equal(pads.busy, false)
})
