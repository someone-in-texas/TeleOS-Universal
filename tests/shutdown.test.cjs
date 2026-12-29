'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ControllerHub } = require('../src/input/hub.cjs')
const { powerDown, completion } = require('../src/input/shutdown.cjs')

test('HOST-06 request connection-specific sleep first, fall back at four seconds, stop at six', async () => {
  const devices = new Map([1, 2, 3, 4, 5].map(i => [i, {}]))
  const sent = []
  let time = 0
  function controls(token) {
    return {
      sleep: token < 4 && (() => {
        sent.push([time, token, 'sleep'])
        if (token === 1) devices.delete(token)
        if (token === 2) return Promise.reject(new Error('unsupported'))
        return true // ACK, still connected
      }),
      disconnect: token < 5 && (() => {
        sent.push([time, token, 'disconnect'])
        if (token !== 3) devices.delete(token)
      })
    }
  }
  const count = await powerDown(devices, controls, () => time, async ms => {
    assert.ok(ms > 0 && ms <= 75)
    time += ms
    devices.set(6, {}) // A new connection never inherits a pending operation.
  })
  assert.deepEqual(sent, [[0, 1, 'sleep'], [0, 2, 'sleep'], [0, 3, 'sleep'], [0, 4, 'disconnect'],
    [4000, 2, 'disconnect'], [4000, 3, 'disconnect']])
  assert.equal(time, 6000)
  assert.equal(count, 2)
  assert.deepEqual(completion(count, true), { message: '2 controllers may need to be turned off manually.', duration: 2000 })
})

test('HOST-06 a late timer still sends one fallback without extending the wait', async () => {
  let time = 0
  const sent = []
  const devices = new Map([[1, {}], [2, {}]])
  const remaining = await powerDown(devices, token => ({
    sleep() { sent.push(['sleep', token]) },
    disconnect() { sent.push(['disconnect', token]) }
  }), () => time, async () => {
    assert.equal(time, 0)
    time = 7000
    devices.set(2, {})
  })
  assert.deepEqual(sent, [['sleep', 1], ['sleep', 2], ['disconnect', 1]])
  assert.equal(remaining, 1)
})

test('HOST-06 stop waiting when the exact connections leave, ignoring a reconnect at the same address', async () => {
  let time = 0, repeats = 0
  const devices = new Map([[1, {}]])
  const state = await powerDown(devices, () => ({
    sleep() { throw new Error('cannot send') }, disconnect() { repeats++ }
  }), () => time, async ms => {
    time += ms
    if (time >= 2500) devices.set(1, {})
  })
  assert.equal(state, 0)
  assert.equal(repeats, 0)
  assert.ok(time >= 2500 && time <= 2575)
  assert.deepEqual(completion(0, true), { message: 'Closing the suspended game…', duration: 1800 })
  assert.deepEqual(completion(0, false), { message: 'Quitting TeleOS…', duration: 1800 })
})

test('HOST-06 a profile and a recognized name cannot request sleep or disconnect', async () => {
  const devices = new Map([[1, { id: 'Pro Controller', switchLayout: true, rumble: true }]])
  assert.equal(await powerDown(new Map()), 0)
  assert.equal(await powerDown(devices), 1)
  const count = await powerDown(devices, () => undefined, () => 0, () => assert.fail('Unexpected delay'))
  assert.equal(count, 1)
  assert.equal(completion(count, false).message, 'One controller may need to be turned off manually.')
})

test('HOST-05 power off immediately locks out input, stops output and covers the waiting connection once', async () => {
  const sent = [], motors = []
  const hub = new ControllerHub({
    output: async (...args) => { motors.push(args); return true },
    power: token => ({ sleep: () => { sent.push(token); hub.event({ kind: 'drop', token }) } })
  })
  const context = { active: true, playing: false, count: 4, panel: 'power', usingPad: false, haptics: true }
  hub.context(context)
  for (let token = 1; token <= 5; token++) hub.event({ kind: 'add', token, key: token, rumble: true })
  assert.equal(hub.seats.waiting.length, 1)
  hub.pulse(0, 1, 'tick')
  assert.equal(motors[0][3], 13)
  const result = hub.powerDown()
  assert.deepEqual(motors[1], [1, 0, 0, 0])
  assert.equal(hub.active, false)
  hub.context({ ...context, panel: null })
  assert.equal(hub.active, false)
  assert.equal(hub.powerDown(), result)
  assert.equal(await result, 0)
  assert.deepEqual(sent, [1, 2, 3, 4, 5])
  hub.event({ kind: 'add', token: 6, key: 2 })
  hub.context(context)
  assert.equal(hub.active, false)
  assert.equal(await hub.powerDown(), 0)
  assert.equal(sent.length, 5)
})
