'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')
const { snapshot } = require('./snapshot.cjs')
const { panelControls } = require('./accessibility.cjs')
const { InputSources } = require('../input/sources.cjs')
const { centered } = require('../input/frames.cjs')
const { sample, full, reply } = require('./switch.cjs')

async function changed(check, name) {
  const end = performance.now() + 6000
  let delay = 4
  while (performance.now() < end) {
    if (check()) return
    await wait(delay)
    delay = Math.min(12, delay * 2)
  }
  assert.fail('Controller check did not reach ' + name)
}

async function verifyUSB(desktop) {
  const { menu, controllers, contents } = desktop
  const { hub } = controllers
  assert.ok(desktop.smoke && controllers.mode === 'virtual' && !desktop.live && !menu.layer)
  const index = menu.home.profiles.findIndex(profile => profile.id === 'demo.survey-pad')
  const mapping = menu.home.profiles[index]
  const wireless = menu.home.inputProfiles.entries.some(row => ['switch-pro', 'horipad'].includes(row.driver))
  controllers.selectReports(mapping.manifest, wireless)
  assert.equal(await controllers.openReports(), true)
  const send = key => desktop.dispatch(key)
  const endpoint = controllers.readers.get(mapping.id)
  const descriptor = Buffer.from('05010905a1018507050919012908750195088102050109397504950181428103' +
    '093009317510950281020933093409320935750895048102c0', 'hex')
  const rest = Buffer.from([7, 0, 8, 0, 0, 128, 0, 0, 128, 50, 32])
  const pressed = Buffer.from([7, 1, 7, 255, 127, 0, 0, 13, 255, 100, 255])
  const input = frame => endpoint.simulate('input', 1, frame)
  const released = () => changed(() => !hub.players[0].gate.waiting &&
    hub.players[0].gate.state.buttons[0] === 0, 'USB neutral')
  endpoint.simulate('open', 1, descriptor)
  input(rest.subarray(0, 10))
  input(Buffer.concat([rest, Buffer.from([0])]))
  input(rest)
  await changed(() => hub.players[0]?.id === 'f00d-0007-Survey Pad', 'USB report connection')
  await send('settings')
  await send('click-category-controllers')
  await send('click-types')
  await send('click-profile-' + index)
  assert.equal(menu.view().panel.controls, 'Virtual USB test selected.')
  assert.ok(menu.view().panel.text.includes('F00D:0007'))
  assert.ok(menu.view().panel.text.includes('Report 7  ·  11 bytes'))
  assert.ok(menu.view().panel.text.includes('Capture button mapped'))
  await send('back')
  await send('back')
  await send('click-controllers')
  await send('click-player-0')
  await send('click-test')
  await until(contents, function usbTester() { return document.querySelector('.padLab')?.textContent.includes('Survey Pad') })
  input(pressed)
  await until(contents, function usbReport() {
    const value = i => document.querySelector('[data-button="' + i + '"]').getAttribute('aria-valuenow')
    const coordinates = [...document.querySelectorAll('.coordinates')].map(node => node.textContent)
    return value(0) === '100' && value(6) === '50' && value(7) === '100' && value(12) === '100' &&
      value(14) === '100' && coordinates.join('/') === '1.00, 1.00/0.00, 1.00'
  })
  await panelControls(contents, 'usb')
  await snapshot(contents, 'usb')
  input(rest)
  await released()
  await send('home')
  await send('select')
  const { game } = desktop.live
  await until(game.contents, function connected() { return navigator.getGamepads()[0]?.id === 'f00d-0007-Survey Pad' })
  input(pressed)
  await until(game.contents, function mappedInGame() {
    const first = navigator.getGamepads()[0]
    return first.buttons[0].pressed && first.buttons[6].value === .5 && first.buttons[7].pressed &&
      first.buttons[12].pressed && first.buttons[14].pressed && first.axes.join('/') === '1/1/0/1'
  })
  assert.deepEqual(await read(game.contents, function gameAccess() {
    const first = TeleOS.pollGamepads()[0]
    return [first.buttons.length, first.buttons[16].value, first.mapping, first.vibrationActuator,
      TeleOS.getRumbleCapabilities(0), 'capture' in first, 'report' in first]
  }), [17, 0, 'standard', null, null, false, false])
  input(rest)
  await released()
  // The host can see neutral before the game has painted the release or
  // finished reading its saves. Check the game side before requesting Home.
  await until(game.contents, function usbReleased() {
    const pad = navigator.getGamepads()[0]
    return document.readyState === 'complete' && !document.body.matches('[aria-busy=true]') &&
      pad?.id === 'f00d-0007-Survey Pad' && !pad.buttons.some(button => button.pressed)
  })
  await read(game.contents, function releasedFrame() {
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
  })
  const home = Buffer.from(rest)
  home[1] = 2
  input(home)
  await changed(() => game.suspended && menu.phase === 'home', 'USB Home button')
  input(rest)
  await released()
  // The menu changes first. Require a real checkpoint and a suspended
  // renderer before Resume, keeping both normal session deadlines.
  if (game.saves) {
    assert.ok(game.saves.frozen && game.saves.draining)
    await game.saves.draining
    assert.equal(game.saves.lastFailure, undefined)
  }
  await until(game.contents, function usbPaused() { return TeleOS.suspended })
  await send('select')
  assert.equal(desktop.live.game, game)
  endpoint.simulate('close', 1)
  await until(game.contents, function dropped() { return navigator.getGamepads()[0] === null })
  assert.equal(hub.devices.size, 0)
  const readers = wireless ? await verifySwitchInput(desktop, game) : 0
  await desktop.stop()
  desktop.toast('')
  desktop.present()
  return readers
}

async function verifySwitchInput({ controllers, menu }, game) {
  const { hub, readers } = controllers
  let checked = 0
  for (const pro of [true, false]) {
    const { descriptor, profile } = sample(pro)
    const endpoint = readers.get(profile.id)
    if (!menu.home.inputProfiles.entries.some(mapping => mapping.id === profile.id)) continue
    assert.ok(endpoint)
    assert.ok(menu.switchInputs.has(profile.id))
    const input = bytes => endpoint.simulate('input', 1, bytes)
    endpoint.simulate('open', 1, descriptor)
    input(reply(0x31, 0xb0))
    input(full().subarray(0, 48))
    input(Buffer.from('3f0000080080008000800080', 'hex'))
    await until(game.contents, function switchInputReady() {
      const pad = navigator.getGamepads()[0]
      return pad?.switchLayout && !pad.buttons.some(button => button.pressed)
    })
    const pressed = full([3482, 614], [2048, 2048], 96)
    pressed[3] = 4
    input(pressed)
    await until(game.contents, function directButton() {
      const pad = navigator.getGamepads()[0]
      return pad.buttons[0].pressed && pad.axes[0] === 1 && pad.axes[1] === 1
    })
    assert.deepEqual(await read(game.contents, function inputOnly() {
      const pad = navigator.getGamepads()[0]
      return [pad.id, pad.vibrationActuator, TeleOS.getRumbleCapabilities(0), 'address' in pad, 'report' in pad]
    }), [pro ? '057e-2009-Pro Controller' : '0f0d-00f6-Lic Pro Controller', null, null, false, false])
    assert.equal(hub.describe()[0].power.bars, 3)
    assert.equal(hub.players[0].link, undefined)
    input(full())
    endpoint.simulate('close', 1)
    await until(game.contents, function disconnected() { return navigator.getGamepads()[0] === null })
    assert.equal(hub.devices.size, 0)
    checked++
  }
  return checked
}

async function verifyWireless(desktop) {
  const { menu, controllers, contents } = desktop
  const { hub } = controllers
  const profiles = menu.home.inputProfiles
  assert.ok(desktop.smoke && controllers.mode === 'virtual' && !hub.devices.size)
  if (!['switch-pro', 'horipad'].every(driver => profiles.entries.some(row => row.driver === driver))) return false
  const sources = new InputSources(profiles, event => hub.event(event))
  const attach = (pro, key, bars) => {
    const { device, descriptor } = sample(pro)
    const packets = []
    const connection = sources.wireless(device, descriptor, key, bytes => { packets.push(bytes); return true })
    connection.input(full(undefined, undefined, bars << 5))
    return { connection, packets }
  }
  const first = attach(true, 1, 3)
  const second = attach(false, 2, 1)
  await changed(() => desktop.power.notice.visible, 'one-bar battery warning')
  assert.equal(desktop.power.warnings.current.index, 1)
  await until(desktop.power.notice.contents, function padWarning() {
    const card = document.querySelector('[data-kind=power]')
    const label = card?.querySelector('p[role=status]')
    return label?.clientWidth && label.scrollWidth <= label.clientWidth &&
      label.querySelector('strong')?.textContent === 'Player 2  ·  Battery critical' &&
      card.querySelector('p span')?.textContent === 'Plug in this controller to charge it.' &&
      card.querySelectorAll('[data-seat="1"] .seatLamps .on').length === 2
  })
  await snapshot(desktop.power.notice.contents, 'padAlert')
  await desktop.dispatch('controllers')
  await until(contents, function controllerLabels() {
    const first = document.querySelector('[data-id="player-0"]')
    const second = document.querySelector('[data-id="player-1"]')
    return first?.textContent.includes('Nintendo Switch Pro Controller') &&
      first.querySelector('.rumbleTag')?.getAttribute('aria-label') === 'Supports vibration' &&
      second?.querySelector('.chargeBadge.critical')?.textContent === '1/4 · Critical' &&
      second.querySelector('.chargeBadge').getAttribute('aria-label') === 'Battery 1 of 4 bars · Critical' &&
      second.querySelectorAll('.seatLamps .on').length === 2 && !second.querySelector('.rumbleTag')
  })
  assert.equal(menu.players[0].rumble, true)
  assert.equal(menu.players[1].rumble, false)
  second.connection.input(reply(0x31, 0xb0, 0x30))
  await until(contents, function charging() {
    return document.querySelector('[data-id="player-1"] .chargeBadge.charging')?.textContent.includes('Charging')
  })
  assert.equal(desktop.power.warnings.current, null)
  await wait(140)
  await panelControls(contents, 'wireless')
  await snapshot(contents, 'wireless')
  await changed(() => second.packets.length === 1, 'HORIPAD initial light')
  assert.deepEqual([...second.packets[0].subarray(10, 12)], [0x30, 3])
  second.connection.input(reply(0x30))
  await changed(() => first.packets.length === 3, 'Pro calibration blocks and initial light')
  assert.deepEqual(first.packets.map(bytes => [bytes[10], bytes[11]]), [[16, 61], [16, 16], [48, 1]])
  first.connection.input(reply(0x30))
  await changed(() => first.packets.at(-1)[10] === 0x31, 'Pro light readback')
  await desktop.dispatch('click-order')
  await desktop.dispatch('click-seat-1')
  await desktop.dispatch('click-seat-0')
  first.connection.input(reply(0x31, 0xb0))
  await changed(() => first.packets.length >= 5 && second.packets.length >= 2, 'both lights after swap')
  assert.equal(first.packets[4][11], 3)
  assert.equal(second.packets[1][11], 1)
  assert.equal(menu.players[1].name, 'Nintendo Switch Pro Controller')
  assert.equal(menu.players[0].name, 'Wireless HORIPAD')
  first.connection.input(reply(0x30))
  second.connection.input(reply(0x30))
  await desktop.dispatch('back')
  await desktop.dispatch('click-player-1')
  await until(contents, function proActions() {
    return document.querySelector('.padHeader[data-seat="1"]')?.textContent.includes('Switch layout') &&
      document.querySelector('.padHeader .chargeBadge')?.textContent === '4/4 · Full' &&
      document.querySelector('[data-id^="light-"] .name')?.textContent === 'Set Player 2 light' &&
      document.querySelector('[data-id^="light-"] .padDetail')?.textContent === 'Bluetooth' &&
      document.querySelectorAll('[data-panel="player"] .choice').length === 3 &&
      document.querySelector('[data-id^="sleep-"]')?.textContent.includes('Disconnect Controller')
  })
  await wait(120)
  await panelControls(contents, 'player')
  await snapshot(contents, 'player')
  const prior = first.packets.length
  await read(contents, function identify() { document.querySelector('[data-id^="light-"]').click() })
  await changed(() => first.packets.slice(prior).some(bytes => bytes[10] === 0x30 && bytes[11] === 3),
    'manual second seat light')
  first.connection.input(reply(0x30))
  await read(contents, function sleep() { document.querySelector('[data-id^="sleep-"]').click() })
  await changed(() => first.packets.at(-1)[10] === 0x06, 'sleep')
  first.connection.input(reply(0x06))
  assert.equal(hub.devices.size, 2)
  assert.equal(menu.players[1].sleeping, true)
  first.connection.close()
  assert.equal(hub.devices.size, 1)
  assert.equal(menu.layer.key, 'player')
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('home')
  sources.close()
  assert.equal(hub.devices.size, 0)
  return true
}

// Hold one real SDL button until both the guest's input and its visible
// handoff are observed. Sending the press and release in the same write
// made a missing frame indistinguishable from a missing notification.
async function guestHint(controllers, set) {
  const { hub, overlay } = controllers
  const guest = hub.players[1]
  assert.equal(guest?.token, 1)
  const ready = () => hub.active && hub.playing && hub.count === 1 && hub.players[1] === guest &&
    !guest.gate.waiting && centered(guest.gate.state)
  await changed(ready, 'guest ready')
  assert.equal(hub.hintSeat, undefined)
  set(1, 1 << 1)
  try {
    await changed(() => guest.gate.state.buttons[1] === 1, 'guest press')
    await changed(() => hub.hintSeat === 1 && overlay.visible, 'guest hint')
  } finally {
    set(1)
  }
  await changed(ready, 'guest release')
  assert.ok(hub.hintSeat === 1 && overlay.visible)
}

// Inspecting the card and capturing it can use up its four-second shortcut.
// Change the game's player count through its public API to finish that turn.
// The motor check must start with no card and use a new, observed guest press.
async function prepareHandoff({ hub, overlay }, players) {
  const guest = hub.players[1]
  assert.equal(guest?.token, 1)
  for (const count of [2, 1]) {
    assert.equal(await players(count), true)
    await changed(() => hub.count === count && !overlay.visible && hub.hintSeat === undefined,
      'guest reset')
    assert.equal(hub.players[1], guest)
    assert.ok(hub.playing && hub.active)
  }
}

async function verifyControllers(desktop, stage) {
  const { controllers, contents, menu } = desktop
  const { hub, service } = controllers
  assert.equal(controllers.mode, 'virtual')
  const set = (key, mask = 0, axes) => service.simulate('set', key, { mask, axes })
  const tap = (key, bit) => { set(key, 1 << bit); set(key) }
  const panel = key => changed(() => menu.layer?.key === key, key)
  const focus = key => changed(() => (menu.layer?.focus || menu.focus) === key, key)
  const readyForPad = () => changed(() => hub.now() >= hub.priority.desktopUntil, 'end of desktop priority')
  const shot = async name => {
    await wait(120)
    await panelControls(contents, name)
    await snapshot(contents, name)
  }
  for (let i = 1; i <= 5; i++) service.simulate('attach', i, { switchLayout: i === 2 })
  await changed(() => hub.devices.size === 5 && hub.seats.waiting.length === 1, 'waiting player')
  const waiting = menu.toast
  assert.match(waiting, /All four seats are full/)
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

  // Player 1 can continue into Controllers while the second player
  // reads the hint. Opening the panel must not consume the shortcut.
  // Stay on the controller path between handoffs. A simulated desktop
  // command here starts a fresh keyboard priority window for every setup.
  const navigate = key => desktop.dispatch(key, true)
  await navigate('home')
  await navigate('right')
  assert.notEqual(menu.card, 'game')
  await readyForPad()
  tap(1, 12)
  await focus('controllers')
  tap(2, 12)
  await changed(() => hub.hintSeat === 1 && controllers.overlay.visible, 'second player at Home')
  tap(1, 0)
  await panel('controllers')
  assert.ok(controllers.overlay.visible && hub.hintSeat === 1)
  await changed(() => hub.now() >= hub.priority.firstUntil, 'player 1 finished navigating')
  tap(2, 5)
  await panel('order')
  assert.equal(menu.layer.focus, 'seat-1')
  assert.equal(menu.card, 'game')
  tap(1, 5)
  await changed(() => !menu.layer && menu.focus === 'game', 'leave Change Order')

  // A second handoff starts inside the Developer Log. Home should
  // dismiss the reader before showing the requested seat.
  await navigate('down')
  await navigate('right')
  assert.equal(menu.focus, 'gallery')
  await navigate('log')
  const reader = desktop.log?.reader
  assert.ok(reader && !reader.closed)
  await readyForPad()
  const beforeScroll = hub.priority.firstUntil
  tap(1, 12)
  await changed(() => hub.priority.firstUntil > beforeScroll, 'navigate the log')
  tap(3, 12)
  await changed(() => hub.hintSeat === 2 && controllers.overlay.visible, 'third player in the log')
  await changed(() => hub.now() >= hub.priority.firstUntil, 'player 1 finished scrolling')
  tap(3, 5)
  await panel('order')
  assert.ok(!desktop.log && reader.closed)
  assert.equal(menu.layer.focus, 'seat-2')
  assert.equal(menu.focus, 'gallery')
  tap(1, 5)
  await changed(() => !menu.layer && menu.focus === 'game', 'leave Change Order after the log')

  // A held direction enters the page once. Repeat timers in the previous
  // pane cannot change the volume. A fresh shoulder press switches pages.
  await navigate('settings')
  assert.equal(menu.settingsPane, 'rail')
  while (menu.layer.focus !== 'category-sound') {
    const before = menu.layer.focus
    await navigate('up')
    assert.notEqual(menu.layer.focus, before)
  }
  await readyForPad()
  const volume = menu.settings.music
  set(1, 1 << 14)
  await changed(() => menu.settingsPane === 'sound', 'enter Sound with the D-pad')
  await wait(570)
  set(1)
  assert.equal(menu.settings.music, volume)
  tap(1, 10)
  await changed(() => menu.settingsPane === 'display', 'next category')
  tap(1, 9)
  await changed(() => menu.settingsPane === 'sound', 'previous category')
  assert.equal(menu.settings.music, volume)
  tap(1, 1)
  await focus('category-sound')
  // The controller's Capture button is independent of keyboard recording.
  await desktop.dispatch('click-category-keyboard')
  await desktop.dispatch('click-keys')
  await desktop.dispatch('click-bind-home')
  await until(contents, function recording() {
    return document.activeElement.matches('.recording[data-id="bind-home"]')
  })
  const binding = menu.shortcuts.hint('home')
  assert.equal(desktop.menus.main.getMenuItemById('capture').enabled, false)
  const existing = new Set((await desktop.photos.request('index')).photos.map(photo => photo.id))
  const receipt = desktop.notice.generation
  tap(1, 15)
  await changed(() => desktop.notice.generation > receipt && desktop.notice.visible, 'shortcut panel capture')
  const { photos } = await desktop.photos.request('index')
  const captures = photos.filter(photo => !existing.has(photo.id))
  assert.equal(captures.length, 1)
  const [photo] = captures
  assert.equal(photo.origin.screen, 'Keyboard & Mouse')
  assert.equal(photo.origin.source, 'TeleOS')
  assert.equal(menu.recording, 'home')
  assert.equal(menu.pad, false)
  await readyForPad()
  tap(1, 1)
  await changed(() => !menu.recording, 'cancel recording with B')
  await focus('bind-home')
  tap(1, 0)
  await changed(() => menu.recording === 'home', 'restart recording')
  tap(1, 5)
  await changed(() => !menu.layer && menu.phase === 'home', 'return from recording')
  assert.equal(menu.shortcuts.hint('home'), binding)

  await desktop.dispatch('hover-game')
  await desktop.dispatch('details')
  await desktop.dispatch('hover-revealGame')
  assert.equal(menu.layer.focus, 'revealGame')
  await readyForPad()
  tap(1, 0)
  await until(contents, function changedInput() {
    return document.querySelector('[data-id="revealGame"]')?.disabled &&
      document.activeElement.dataset.id === 'play'
  })
  assert.equal(menu.layer.key, 'details')
  assert.equal(menu.phase, 'home')
  assert.ok(!desktop.live)
  // A menu transition can finish before the separate SDL helper reports
  // its vibration. Observe the dismissal itself, including the stop, so
  // that a delayed Back pulse cannot masquerade as a left-edge pulse.
  const idle = () => !hub.players[0].motor.active && !service.pending.size &&
    hub.now() - hub.players[0].lastPulse >= 75
  await changed(idle, 'previous menu haptic')
  const pulses = []
  let stopped = false
  controllers.inspectMotor = event => {
    if (event.key === 1) stopped = !event.low && !event.high
    if (event.low || event.high) pulses.push([event.key, event.low, event.high])
  }
  const pulse = async (bit, low, high) => {
    const length = pulses.length
    tap(1, bit)
    await changed(() => pulses.length > length, 'menu haptic')
    assert.deepEqual(pulses[length], [1, low, high])
    await changed(() => stopped && idle(), 'menu stop')
  }
  await pulse(1, 3604, 0)
  await changed(() => !menu.layer, 'dismiss details')
  assert.equal(menu.focus, 'game')
  assert.deepEqual(pulses.splice(0), [[1, 3604, 0]])
  tap(1, 13)
  await wait(110)
  assert.equal(pulses.length, 0)
  await pulse(14, 2949, 2294) // cover
  await pulse(1, 3604, 0) // back
  await pulse(12, 0, 3604) // tick
  await focus('controllers')
  await pulse(0, 5243, 2949) // select
  assert.equal(pulses.length, 4)
  controllers.inspectMotor = null
  await panel('controllers')
  await until(contents, function openSeats() { return document.activeElement.dataset.id === 'order' })
  await shot('controllers')
  tap(1, 0)
  await panel('order')
  tap(2, 3) // Switch X, while P1 still has priority.
  await changed(() => hub.seats.slots[0] === 2, 'promotion')
  assert.equal(menu.players[0].power.percent, 9)
  assert.deepEqual(hub.seats.slots, [2, 1, 3, 4])
  await until(contents, function orderRows() {
    const panel = document.querySelector('[data-panel="order"]')
    const rows = Array.from(panel?.querySelectorAll('[data-seat]') || [])
    return panel?.querySelector('[role=status]')?.textContent.includes('Player 2 is now Player 1.') &&
      rows.length === 4 && rows.every((row, i) => row.querySelectorAll('.seatLamps .on').length === i + 1 &&
        row.querySelector('.padDetail') && !row.querySelector('.chargeBadge, .rumbleTag'))
  })
  await shot('order')
  assert.equal((await desktop.capture.take())?.origin.screen, 'Change Order')
  tap(2, 0)
  await panel('controllers')
  tap(2, 12)
  await focus('player-0')
  tap(2, 1)
  await panel('player')
  assert.equal((await desktop.capture.take())?.origin.screen, 'Player')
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
  assert.equal(menu.toast, '')
  const pending = desktop.capture.take()
  // Expire the earlier controller message while the renderer is painting.
  desktop.expireToast(waiting)
  assert.equal((await pending)?.origin.screen, 'Test Controls')
  set(2)
  set(2, 1)
  await changed(() => !!controllers.hold, 'hold to exit')
  await wait(200)
  set(2)
  await changed(() => !controllers.hold, 'hold canceled')
  assert.equal(menu.layer.key, 'test')
  set(2, 1)
  await panel('player')
  await focus('test')
  set(2)
  tap(2, 0)
  await panel('controllers')
  await focus('order')
  tap(2, 0)
  await changed(() => !menu.layer, 'Home')
  service.simulate('detach', 3)
  await changed(() => hub.seats.slots[2] === 5, 'waiting controller filled P3')
  service.simulate('detach', 4)
  await changed(() => hub.seats.slots[3] === null, 'vacant fourth seat')
  service.simulate('attach', 4)
  await changed(() => hub.seats.slots[3] === 6, 'reconnect')
  await desktop.dispatch('settings')
  await desktop.dispatch('click-category-controllers')
  await desktop.dispatch('click-haptics')
  await desktop.dispatch('home')
  if (menu.home.shops.length) {
    await desktop.dispatch('shop')
    await desktop.dispatch('click-store-0')
    await desktop.dispatch('shelf-0')
    await readyForPad()
    if (menu.shops.shelves.length > 1) {
      tap(2, 10)
      await changed(() => menu.layer.shelf === 1, 'shoulder selected next shelf')
      tap(2, 9)
      await changed(() => menu.layer.shelf === 0, 'previous shelf')
    }
    const shelfCard = menu.layer.focus
    tap(2, 11)
    await changed(() => menu.layer.tool === 'wish', 'Up reaches the shelf heart')
    tap(2, 12)
    await changed(() => !menu.layer.tool && menu.layer.focus === shelfCard, 'Down restores the shelf card')
    tap(2, 1)
    await panel('listing')
    assert.ok(menu.shops.selected.screenshots.length > 1)
    tap(2, 10)
    await changed(() => menu.layer.photo === 1, 'shoulder advanced listing preview')
    tap(2, 9)
    await changed(() => menu.layer.photo === 0, 'previous preview')
    const firstAction = menu.layer.focus
    tap(2, 12)
    await changed(() => menu.layer.focus === 'shopPreview', 'move to previews in the second row')
    tap(2, 11)
    await changed(() => menu.layer.focus === firstAction, 'move up to the first available action')
    await navigate('home')
  }
  await navigate('down')
  assert.equal(menu.focus, 'controllers')
  assert.equal(hub.haptics, false)
  await readyForPad()
  controllers.inspectMotor = event => {
    if (event.low || event.high) pulses.push([event.key, event.low, event.high])
  }
  tap(2, 11)
  await focus('game')
  await wait(110)
  assert.equal(pulses.length, 4)
  controllers.inspectMotor = null
  tap(2, 1)
  await changed(() => menu.phase === 'playing' && !!desktop.live?.game.ready, 'game launch')
  const { game } = desktop.live
  await until(game.contents, function gamePad() {
    return navigator.getGamepads()[0]?.switchLayout && TeleOS.getRumbleCapabilities(0)?.maxDuration === 5000
  })
  assert.equal(await read(game.contents, function solo() { return TeleOS.setPlayerCount(1) }), true)
  await changed(() => hub.count === 1 && hub.playing && hub.active, 'solo controller ownership')
  assert.equal(hub.seats.slots[0], 2)
  assert.deepEqual(await read(game.contents, function holes() {
    return navigator.getGamepads().slice(1)
  }), [null, null, null])
  stage('guestCard')
  await guestHint(controllers, set)
  await until(controllers.overlay.contents, function playerHint() {
    const card = document.querySelector('[data-kind=player]')
    const label = card?.querySelector('p[role=status]')
    return label?.clientWidth && label.scrollWidth <= label.clientWidth &&
      label.querySelector('strong')?.textContent === 'Player 2  ·  Switch to Player 1' &&
      card.querySelector('p span')?.textContent === 'Home › Controllers › Change Order' &&
      card.querySelectorAll('[data-seat="1"] .seatLamps .on').length === 2
  })
  await snapshot(controllers.overlay.contents, 'playerHint')
  if (controllers.overlay.inline) {
    const hint = controllers.overlay.surface.getBounds()
    assert.ok(hint.y > desktop.window.getContentSize()[1] / 2)
    controllers.overlay.avoid({ type: 'mouseMove' })
    assert.ok(controllers.overlay.surface.getBounds().y < hint.y)
    assert.equal(game.suspended, false)
  }
  stage('guestMotor')
  await prepareHandoff(controllers, count => read(game.contents, function players(n) {
    return TeleOS.setPlayerCount(n)
  }, count))
  // A new guest input and a different seat leaving must preserve P1's effect.
  const output = []
  controllers.inspectMotor = ({ key, low, high }) => {
    if (key === 2 || low || high) output.push([key, low, high])
  }
  await read(game.contents, function startEffect() {
    window.testActuator = navigator.getGamepads()[0].vibrationActuator
    window.testEffect = testActuator.pulse(.125, 5000)
  })
  await changed(() => output.length > 0, 'owned motor output')
  assert.deepEqual(output[0], [2, 8192, 8192])
  await guestHint(controllers, set)
  service.simulate('detach', 4)
  await changed(() => !hub.players[3], 'fourth seat left during handoff')
  assert.ok(controllers.overlay.visible && hub.hintSeat === 1 && hub.now() < hub.hintUntil,
    'Expected a live guest hint after the fourth seat left')
  assert.ok(output.every(([key]) => key === 2))
  assert.ok(output.every(([, low, high]) => low === 8192 && high === 8192))
  stage('guestHome')
  tap(1, 5)
  await panel('order')
  assert.equal(menu.layer.focus, 'seat-1')
  assert.equal(game.suspended, true)
  assert.equal(await read(game.contents, function interrupted() { return testEffect }), false)
  await changed(() => output.at(-1)[1] === 0, 'stop on Home')
  assert.deepEqual(output.at(-1), [2, 0, 0])
  controllers.inspectMotor = null
  // Player 2 can navigate immediately after suspending Player 1's game.
  tap(1, 12)
  await focus('seat-2')
  tap(1, 11)
  await focus('seat-1')
  tap(2, 5)
  await changed(() => !menu.layer && menu.suspended, 'suspended game')
  tap(2, 5)
  await changed(() => menu.phase === 'playing' && !game.suspended, 'resume')
  assert.equal(desktop.live.game, game)
  service.simulate('attach', 4)
  await changed(() => hub.players[3], 'fourth seat returned')
  service.simulate('detach', 2)
  await until(game.contents, function unplugged() { return navigator.getGamepads()[0] === null })
  service.simulate('attach', 2, { switchLayout: true })
  await until(game.contents, function reconnected() { return navigator.getGamepads()[0]?.switchLayout })
  assert.equal(await read(game.contents, function retired() { return testActuator.pulse(.2, 50) }), false)
  tap(2, 5)
  await changed(() => game.suspended, 'final Home')
  await desktop.stop()
}

module.exports = { verifyControllers, verifyUSB, verifyWireless, guestHint, prepareHandoff }
