'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')
const { snapshot } = require('./snapshot.cjs')

async function changed(check, name) {
  const end = performance.now() + 6000
  while (performance.now() < end) {
    if (check()) return
    await wait(12)
  }
  assert.fail('Controller check did not reach ' + name)
}

async function verifyControllers(desktop) {
  const { controllers, contents, menu } = desktop
  const { hub, service } = controllers
  assert.equal(controllers.mode, 'virtual')
  const set = (key, mask = 0, axes) => service.simulate('set', key, { mask, axes })
  const tap = (key, bit) => { set(key, 1 << bit); set(key) }
  const panel = key => changed(() => menu.layer?.key === key, key)
  const focus = key => changed(() => (menu.layer?.focus || menu.focus) === key, key)
  const shot = async name => {
    await wait(120)
    await snapshot(contents, name)
  }
  for (let i = 1; i <= 5; i++) service.simulate('attach', i, { switchLayout: i === 2 })
  await changed(() => hub.devices.size === 5 && hub.seats.waiting.length === 1, 'waiting player')
  await until(contents, function fourLights() {
    return document.querySelectorAll('.players b.connected').length === 4
  })
  hub.event({ token: 2, kind: 'power', status: 1, percent: 9 })
  await changed(() => desktop.power.notice.visible, 'low controller warning')
  assert.equal(desktop.power.warnings.current.index, 1)
  desktop.power.receive({ kind: 'battery', percent: 7 })
  assert.equal(desktop.power.warnings.current.kind, 'pad')
  hub.event({ token: 2, kind: 'power', status: 3, percent: 9 })
  assert.equal(desktop.power.warnings.current.kind, 'host')
  desktop.power.receive({ kind: 'desktop' })
  assert.equal(desktop.power.warnings.current, null)
  await wait(920) // Allow the previous desktop action to yield priority.
  tap(1, 12)
  await focus('controllers')
  tap(1, 0)
  await panel('controllers')
  await until(contents, function openSeats() { return document.activeElement.dataset.id === 'order' })
  await shot('controllers')
  tap(1, 0)
  await panel('order')
  tap(2, 3) // Switch X, while P1 still has priority.
  await changed(() => hub.seats.slots[0] === 2, 'promotion')
  assert.equal(menu.players[0].power.percent, 9)
  assert.deepEqual(hub.seats.slots, [2, 1, 3, 4])
  await shot('order')
  tap(2, 0)
  await panel('controllers')
  tap(2, 12)
  await focus('player-0')
  tap(2, 1)
  await panel('player')
  tap(2, 1)
  await panel('test')
  set(2, (1 << 1) | (1 << 9) | (1 << 14), [-19500, -14800, 23000, 7200, 19000, -32768])
  await until(contents, function switches() {
    return document.querySelector('.padLab [data-button="1"].down')?.textContent === 'A' &&
      document.querySelector('.padLab [data-button="4"].down')?.textContent === 'L' &&
      document.querySelector('.padLab [data-button="6"].down')?.getAttribute('aria-valuenow') === '79' &&
      document.querySelector('.stick')?.getAttribute('aria-label').includes('-0.60')
  })
  assert.deepEqual(await read(contents, function controls() {
    const buttons = Array.from(document.querySelectorAll('.padLab [data-button]'))
    return [buttons.length, buttons.every(node => node.hasAttribute('aria-valuetext')),
      document.activeElement.dataset.id, document.querySelector('.testDone').getBoundingClientRect().bottom < innerHeight]
  }), [16, true, 'back', true])
  await shot('tester')
  set(2)
  set(2, 1)
  await changed(() => !!controllers.hold, 'hold to exit')
  await wait(200)
  set(2)
  await changed(() => !controllers.hold, 'hold canceled')
  assert.equal(menu.layer.key, 'test')
  set(2, 1)
  await panel('player')
  set(2)
  tap(2, 0)
  await panel('controllers')
  tap(2, 0)
  await changed(() => !menu.layer, 'Home')
  service.simulate('detach', 3)
  await changed(() => hub.seats.slots[2] === 5, 'waiting controller filled P3')
  service.simulate('detach', 4)
  await changed(() => hub.seats.slots[3] === null, 'vacant fourth seat')
  service.simulate('attach', 4)
  await changed(() => hub.seats.slots[3] === 6, 'reconnect')
  tap(2, 11)
  await focus('game')
  tap(2, 1)
  await changed(() => menu.phase === 'playing' && !!desktop.live?.game.ready, 'game launch')
  const { game } = desktop.live
  await until(game.contents, function gamePad() {
    return navigator.getGamepads()[0]?.switchLayout && TeleOS.getRumbleCapabilities(0)?.maxDuration === 5000
  })
  assert.equal(await read(game.contents, function solo() {
    window.testActuator = navigator.getGamepads()[0].vibrationActuator
    window.testEffect = testActuator.pulse(.125, 5000)
    return TeleOS.setPlayerCount(1)
  }), true)
  await changed(() => hub.count === 1 && controllers.lastOutput?.key === 2 &&
    controllers.lastOutput.low === 8192, 'owned motor output')
  assert.deepEqual(await read(game.contents, function holes() {
    return navigator.getGamepads().slice(1)
  }), [null, null, null])
  tap(1, 1)
  await changed(() => hub.hintSeat === 1 && controllers.overlay.visible, 'guest hint')
  tap(1, 5)
  await panel('order')
  assert.equal(menu.layer.focus, 'seat-1')
  assert.equal(game.suspended, true)
  assert.equal(await read(game.contents, function interrupted() { return testEffect }), false)
  await changed(() => controllers.lastOutput.low === 0, 'stop on Home')
  tap(2, 5)
  await changed(() => !menu.layer && menu.suspended, 'suspended game')
  tap(2, 5)
  await changed(() => menu.phase === 'playing' && !game.suspended, 'resume')
  assert.equal(desktop.live.game, game)
  service.simulate('detach', 2)
  await until(game.contents, function unplugged() { return navigator.getGamepads()[0] === null })
  service.simulate('attach', 2, { switchLayout: true })
  await until(game.contents, function reconnected() { return navigator.getGamepads()[0]?.switchLayout })
  assert.equal(await read(game.contents, function retired() { return testActuator.pulse(.2, 50) }), false)
  tap(2, 5)
  await changed(() => game.suspended, 'final Home')
  await desktop.stop()
}

module.exports = { verifyControllers }
