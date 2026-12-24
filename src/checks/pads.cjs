'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')
const { Motor } = require('../input/motor.cjs')
const { InputSources } = require('../input/sources.cjs')
const { ControllerHub } = require('../input/hub.cjs')
const { sample, full, reply } = require('./switch.cjs')
const { levels } = require('../input/switch-output.cjs')
const neutralHat = 8 * 2 / 7 - 1

// Only synthetic button and stick values cross into the report collector.
// Order is first poll, live, buffered, current stick, second poll, expired,
// then the count after shrinking and held, released-and-pressed after growing.
const expectedPolls = Object.freeze([false, false, true, 0.65, false, false, 2, false, true])
function verifiedPolls(trace) {
  return Array.isArray(trace) && trace.length === expectedPolls.length &&
    expectedPolls.every((value, i) => trace[i] === value)
}

function pad(id, flags = {}) {
  return { id, axes: [0, 0, 0, 0], buttons: Array(16).fill(0), ...flags }
}

async function verifyPads({ game, contents }) {
  const one = pad('Wireless HORIPAD', { verifiedHoripad: true })
  const three = pad('Switch layout', { switchLayout: true })
  const { profiles, device, descriptor } = sample(false)
  const hub = new ControllerHub()
  hub.context({ active: true, count: 4, playing: true })
  const sources = new InputSources(profiles, event => hub.event(event))
  const wireless = sources.wireless({ ...device, serial: 'private' }, descriptor)
  wireless.input(full())
  const input = () => game.input([one, null, three, hub.frames()[0]])
  await read(contents, function listen() {
    window.edges = []
    addEventListener('gamepadconnected', e => edges.push(['in', e.gamepad.index]))
    addEventListener('gamepaddisconnected', e => edges.push(['out', e.gamepad.index]))
  })
  await input()
  await input()
  const initial = await read(contents, function sampled() {
    const seats = navigator.getGamepads()
    const [a, b, c, d] = seats
    window.lastSeat = c
    return [seats.length, seats !== navigator.getGamepads(), b, c.index, c.switchLayout,
      a.buttons.length, a.axes.length, a.buttons[16].value, a.mapping, Object.isFrozen(a),
      Object.isFrozen(a.axes), Object.isFrozen(a.buttons[0]), d.buttons.length, d.axes.length,
      d.mapping, d.axes[0], TeleOS.getRumbleCapabilities(0), a.vibrationActuator, edges]
  })
  assert.deepEqual(initial, [4, true, null, 2, true, 17, 4, 0, 'standard', true, true, true,
    16, 5, '', neutralHat, null, null, [['in', 0], ['in', 2], ['in', 3]]])
  one.buttons[0] = 1
  await input()
  one.buttons[0] = 0
  await input()
  const before = await read(contents, function first() { return TeleOS.pollGamepads()[0].buttons[0].pressed })
  assert.equal(before, false)
  one.buttons[0] = 1
  await input()
  one.axes[0] = 0.65
  one.buttons[0] = 0
  await input()
  const readings = await read(contents, function buffered() {
    const live = navigator.getGamepads()
    const latched = TeleOS.pollGamepads()
    return [live[0].buttons[0].pressed, latched[0].buttons[0].pressed, latched[0].axes[0],
      TeleOS.pollGamepads()[0].buttons[0].pressed, live[2] === lastSeat, live[2].timestamp === lastSeat.timestamp]
  })
  assert.deepEqual(readings, [false, true, 0.65, false, true, true])
  one.buttons[0] = 1
  await input()
  one.buttons[0] = 0
  await input()
  await wait(100)
  const after = await read(contents, function expired() { return TeleOS.pollGamepads()[0].buttons[0].pressed })
  assert.equal(after, false)
  const hat = full([3482, 2048], [2048, 3482])
  hat[5] = 2
  wireless.input(hat)
  await input()
  assert.deepEqual(await read(contents, function rawHat() {
    const d = navigator.getGamepads()[3]
    return [d.axes, d.buttons.slice(12).map(button => button.value), d.id,
      d.vibrationActuator, TeleOS.getRumbleCapabilities(3), 'wireless' in d, 'serial' in d]
  }), [[-1, 1, 0, 0, -1], [0, 0, 0, 0], '0f0d-00f6-Lic Pro Controller', null, null, false, false])
  one.buttons[1] = 1
  await input()
  await game.suspend()
  assert.deepEqual(await read(contents, function neutral() {
    const [pad, , , d] = TeleOS.pollGamepads()
    return [pad.buttons[1].pressed, pad.axes[0], d.mapping, d.axes[0]]
  }), [false, 0, '', neutralHat])
  await game.resume()
  assert.equal(await read(contents, function released() { return TeleOS.pollGamepads()[0].buttons[1].pressed }), false)
  three.buttons[1] = 1
  await input()
  const counts = await read(contents, function smaller() {
    return [TeleOS.setPlayerCount(2), TeleOS.setPlayerCount(2), TeleOS.setPlayerCount(0),
      TeleOS.setPlayerCount(2.5), TeleOS.setPlayerCount('2'), TeleOS.setPlayerCount(5),
      TeleOS.playerCount, navigator.getGamepads().slice(2),
      TeleOS.setPlayerCount(4), navigator.getGamepads().slice(2)]
  })
  assert.deepEqual(counts, [true, true, false, false, false, false, 2, [null, null], true, [null, null]])
  await until(contents, function expanded() { return !!navigator.getGamepads()[2] })
  const held = await read(contents, function gated() { return navigator.getGamepads()[2].buttons[1].pressed })
  assert.equal(held, false)
  three.buttons[1] = 0
  await input()
  three.buttons[1] = 1
  await input()
  const pressed = await read(contents, function enabled() { return navigator.getGamepads()[2].buttons[1].pressed })
  assert.equal(pressed, true)
  wireless.close()
  sources.close()
  hub.clear()
  await game.input([null, null, null, null])
  assert.deepEqual(await read(contents, function done() { return [TeleOS.pollGamepads(), edges] }),
    [[null, null, null, null], [['in', 0], ['in', 2], ['in', 3], ['out', 2], ['out', 3],
      ['in', 2], ['in', 3], ['out', 0], ['out', 2], ['out', 3]]])
  await verifyRumble(game, contents)
  await verifyPro(game, contents)
  return [before, ...readings.slice(0, 4), after, counts[6], held, pressed]
}

async function verifyRumble(game, contents) {
  const outputs = []
  const motor = new Motor(async (...numbers) => { outputs.push(numbers); return true })
  const second = pad('Game Controller', { rumble: motor.device })
  game.callbacks.rumble = request => request.id === motor.device.id && motor.play(request.effect)
  game.callbacks.stopRumble = first => { if (!first || first <= 1) motor.stop() }
  await game.input([pad('One'), second, pad('Three'), null])
  assert.deepEqual(await read(contents, async function tryMotor() {
    const device = navigator.getGamepads()[1]
    window.previous = device
    const motor = device.vibrationActuator
    const capabilities = TeleOS.getRumbleCapabilities(1)
    const errors = []
    for (const [type, params] of [['unsupported', {}], ['dual-rumble', { weakMagnitude: 2 }]]) {
      try { await motor.playEffect(type, params) } catch (error) { errors.push(error.name) }
    }
    const delayed = motor.playEffect('dual-rumble', { duration: 10, startDelay: 9000, strongMagnitude: .5 })
    const reset = motor.reset()
    return [capabilities.magnitudeLevels, capabilities.maxDuration, capabilities.maxStartDelay,
      motor.type, motor.effects, Object.isFrozen(motor), device.hapticActuators[0] === motor,
      errors, await delayed, await reset, await motor.pulse(.5, 8)]
  }), [null, 5000, 5000, 'dual-rumble', ['dual-rumble'], true, true, ['NotSupportedError', 'TypeError'],
    'preempted', 'complete', true])
  assert.deepEqual(outputs, [[32768, 32768, 8], [0, 0, 0]])
  await game.input([null, second, null, null])
  assert.equal(await read(contents, function unchanged() { return navigator.getGamepads()[1] === previous }), true)
  await read(contents, function pending() {
    window.delayed = previous.vibrationActuator.pulse(.8, 5000)
    TeleOS.setPlayerCount(1)
  })
  assert.deepEqual(await read(contents, async function excluded() {
    return [await delayed, TeleOS.getRumbleCapabilities(1), await previous.vibrationActuator.reset()]
  }), [false, null, 'preempted'])
  assert.deepEqual(outputs.slice(2), [[52428, 52428, 5000], [0, 0, 0]])
  await read(contents, function expand() { TeleOS.setPlayerCount(4) })
  await until(contents, function restored() { return !!navigator.getGamepads()[1] })
  await game.suspend()
  assert.deepEqual(await read(contents, async function muted() {
    return [TeleOS.getRumbleCapabilities(1), await navigator.getGamepads()[1].vibrationActuator.pulse(.1, 50)]
  }), [null, false])
  await game.resume()
  const replacement = new Motor(async () => true)
  await game.input([null, { ...second, rumble: replacement.device }, null, null])
  assert.equal(await read(contents, async function stale() {
    return await previous.vibrationActuator.pulse(.4, 500)
  }), false)
  await game.input([null, null, null, null])
  motor.stop()
}

async function verifyPro(game, contents) {
  const { profiles, device, descriptor } = sample()
  const hub = new ControllerHub()
  hub.context({ active: true, count: 4, playing: true })
  const sources = new InputSources(profiles, event => hub.event(event))
  game.callbacks.rumble = request => hub.rumble(request)
  game.callbacks.stopRumble = first => hub.stop(first)
  const sync = () => game.input(hub.frames())
  const packets = []
  const attach = () => {
    const reader = sources.wireless(device, descriptor, 1, packet => { packets.push(packet); return true })
    reader.input(full())
    return reader
  }
  const first = attach()
  await sync()
  assert.deepEqual(await read(contents, async function pro() {
    const pad = navigator.getGamepads()[0]
    const api = TeleOS.getRumbleCapabilities(0)
    window.originalPro = pad.vibrationActuator
    const effect = await originalPro.playEffect('dual-rumble', { duration: 10,
      strongMagnitude: api.magnitudeLevels[21], weakMagnitude: api.magnitudeLevels[43] })
    return [pad.mapping, pad.axes.length, originalPro.effects, api.strongFrequencyHz, api.weakFrequencyHz,
      api.magnitudeLevels, Object.isFrozen(api.magnitudeLevels), effect]
  }), ['standard', 4, ['dual-rumble'], 160, 320, levels, true, 'complete'])
  assert.deepEqual(packets.map(bytes => bytes[0] === 16 ? [...bytes.subarray(2, 6)] : bytes[10]),
    [0x48, [0, 87, 192, 74], [0, 1, 64, 64]])
  // Carry two rounding boundaries through the page API and host IPC.
  // Both handles should select the same low and high steps as the Mac.
  assert.equal(await read(contents, async function boundary() {
    return originalPro.playEffect('dual-rumble', { duration: 10,
      strongMagnitude: 0.018305301637798706, weakMagnitude: 0.3908519688080353 })
  }), 'complete')
  assert.deepEqual(packets.slice(3).map(bytes => [...bytes.subarray(2, 10)]),
    [[0, 115, 64, 66, 0, 115, 64, 66], [0, 1, 64, 64, 0, 1, 64, 64]])
  await read(contents, function disabled() {
    window.longPro = originalPro.playEffect('dual-rumble', { strongMagnitude: .4, duration: 5000 })
  })
  const end = performance.now() + 2000
  while (packets.length < 6 && performance.now() < end) await wait(10)
  assert.equal(packets.length, 6)
  first.input(reply(0x48, 0))
  await sync()
  assert.deepEqual(await read(contents, async function failed() {
    return [await longPro, navigator.getGamepads()[0].vibrationActuator, TeleOS.getRumbleCapabilities(0)]
  }), ['preempted', null, null])
  assert.deepEqual([...packets.at(-1).subarray(2, 6)], [0, 1, 64, 64])
  first.close()
  await sync()
  const next = attach()
  await sync()
  assert.deepEqual(await read(contents, async function replacement() {
    const actuator = navigator.getGamepads()[0].vibrationActuator
    return [actuator !== originalPro, await originalPro.pulse(1, 50), await actuator.pulse(.1, 8)]
  }), [true, false, true])
  assert.equal(packets.length, 10)
  next.close()
  await sync()
  hub.clear()
  sources.close()
}

module.exports = { verifyPads, pad, verifiedPolls, expectedPolls }
