'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')
const { Motor, rumbleRequest, menuEffect } = require('../src/input/motor.cjs')

function fixture() {
  let time = 0
  const actions = [], reports = [], hints = [], motors = []
  const hub = new ControllerHub({
    action: (...args) => actions.push(args), frames: frames => reports.push(frames),
    hint: index => hints.push(index), output: async (...args) => { motors.push(args); return true }
  }, () => time)
  const context = { active: true, playing: false, count: 4, panel: null, usingPad: false, haptics: true }
  const show = change => hub.context(Object.assign(context, change))
  show({})
  const send = (token, values = {}) => hub.event({ kind: 'state', token, frame: { ...neutral, ...values } })
  const press = (token, index) => send(token, { buttons: neutral.buttons.map((_, i) => Number(i === index)) })
  const add = (token, key = token) => {
    hub.event({ kind: 'add', key, token, switchLayout: token === 2, rumble: true })
    send(token)
  }
  const drop = token => hub.event({ kind: 'drop', token })
  add(1)
  add(2)
  return { hub, show, send, add, drop, press, actions, reports, hints, motors, at: n => { time = n } }
}

function review(player = 1, valid = () => true, pages = 2) {
  const controls = fixture()
  const { hub, press, send, at, actions } = controls
  const key = player === 1 ? 0 : 1
  const tap = index => { press(player, index); send(player) }
  const arm = () => {
    send(player)
    hub.consent.presented()
    at(220)
    hub.tick()
  }
  hub.callbacks.action = (action, index, token) => {
    if (action === 'select') hub.beginConsent(index, token, valid, pages)
    else actions.push(action)
  }
  press(player, key)
  return { ...controls, prompt: hub.consent, arm, tap, key }
}

test('SHOP-13 only the initiating live controller can choose and confirm after presentation', () => {
  for (const player of [1, 2]) {
    const { prompt, hub, at, press, tap, send, key, actions } = review(player)
    const other = player === 1 ? 2 : 1
    at(1000)
    hub.tick()
    assert.equal(prompt.phase, 'waiting')
    prompt.presented()
    send(player)
    tap(15)
    at(1219)
    hub.tick()
    press(player, 15)
    assert.equal(prompt.phase, 'waiting')
    at(1220)
    prompt.presented()
    hub.tick()
    assert.equal(prompt.phase, 'armed')
    assert.equal(prompt.install, false)
    tap(key) // no neutral since the Right that arrived too early
    press(other, 15)
    send(other)
    assert.equal(prompt.install, false)
    tap(15)
    assert.equal(prompt.install, true)
    press(other, 1 - key)
    send(other)
    tap(9) // Start is Select elsewhere, never confirm here
    send(player, { buttons: neutral.buttons.map((_, i) => Number([key, 5].includes(i))) })
    send(player)
    assert.equal(prompt.phase, 'armed')
    tap(key)
    assert.equal(prompt.phase, 'checking')
    assert.deepEqual(actions, [])
    assert.equal(prompt.consume(), true)
    assert.equal(prompt.consume(), false)
    assert.equal(hub.consent, null)
  }
})

test('SHOP-13 details restore Cancel, paginate within bounds and never arm an install', () => {
  const { prompt, arm, tap } = review()
  arm()
  tap(15)
  tap(2)
  assert.equal(prompt.detail, 0)
  for (const button of [15, 5, 13, 0]) tap(button)
  assert.equal(prompt.detail, 1)
  for (const button of [12, 4, 14]) tap(button)
  assert.equal(prompt.detail, 0)
  tap(2)
  assert.equal(prompt.detail, null)
  assert.equal(prompt.install, false)
  tap(0)
  assert.equal(prompt.phase, 'canceled')
  assert.equal(prompt.consume(), false)
})

test('SHOP-13 loss of input ownership or approval cancels even during final checks', () => {
  for (const cancel of [
    ({ send }) => send(2, { home: true }),
    ({ press }) => press(2, 0),
    ({ press }) => press(1, 1),
    ({ drop, add }) => { drop(1); add(1) },
    ({ show }) => show({ active: false }),
    ({ show }) => show({ panel: 'settings', usingPad: true }),
    ({ hub }) => hub.desktop(false),
    ({ hub }) => hub.desktop(true),
    ({ hub }) => hub.clear()
  ]) {
    const controls = review()
    const { prompt, arm, tap } = controls
    arm()
    tap(15)
    tap(0)
    assert.equal(prompt.phase, 'checking')
    cancel(controls)
    assert.equal(prompt.phase, 'canceled')
    assert.equal(prompt.consume(), false)
  }
  for (const failure of [() => false, () => { throw Error() }, () => Promise.resolve(true)]) {
    let valid = () => true
    const { prompt, arm, tap } = review(1, () => valid())
    arm()
    tap(15)
    tap(0)
    valid = failure
    assert.equal(prompt.consume(), false)
    assert.equal(prompt.phase, 'canceled')
  }
})

test('SHOP-13 the original press must itself be fresh and isolated', () => {
  const { hub, press, send } = fixture()
  const begin = () => hub.beginConsent(0, 1, () => true)
  press(1, 0)
  assert.throws(begin)
  hub.callbacks.action = begin
  send(1)
  assert.throws(() => press(1, 9))
  send(1)
  assert.throws(() => send(1, { buttons: [1, ...neutral.buttons.slice(1)], axes: [.4, 0, 0, 0] }))
  assert.throws(() => review(1, () => false))
  assert.throws(() => review(1, () => true, -1))
})

test('PAD-08 transitions release held input and a waiting controller never inherits the previous player’s commands', () => {
  const { hub, show, press, add, drop, send, actions, reports } = fixture()
  press(2, 1)
  assert.deepEqual(actions.pop(), ['select', 1, 2])
  show({ panel: 'details' })
  press(2, 1)
  assert.equal(hub.frames()[1].buttons[1], 0)
  send(2)
  press(2, 0)
  assert.deepEqual(actions.pop(), ['back', 1, 2])
  show({ active: false })
  press(1, 0)
  show({ active: true })
  press(1, 1)
  assert.equal(actions.length, 0)
  send(1)
  for (const i of [3, 4, 5]) add(i)
  press(5, 1)
  drop(2)
  assert.equal(reports.at(-2)[1], null)
  assert.equal(hub.frames()[1].buttons[1], 0)
  assert.equal(hub.players[1].token, 5)
  assert.equal(hub.describe()[1].switchLayout, false)
  send(5)
  press(5, 1)
  assert.deepEqual(actions.pop(), ['back', 1, 5])
  assert.equal(hub.move(1, 0), false)
  show({ panel: 'order' })
  assert.equal(hub.move(1, 0), true)
  assert.equal(hub.players[0].token, 5)
  assert.equal(hub.frames()[0].buttons[1], 0)
  hub.clear()
  assert.deepEqual(hub.frames(), [null, null, null, null])
})

test('HOME-07 desktop cancels repeats, Capture stays reserved and promotion bypasses only P1 priority', () => {
  const { hub, show, press, send, actions, at, hints } = fixture()
  press(1, 15)
  at(340)
  hub.tick()
  hub.desktop(true)
  send(2, { capture: true })
  press(2, 3)
  at(1100)
  hub.tick()
  assert.deepEqual(actions, [['right', 0, 1], ['right', 0, 1], ['capture', 1, 2]])
  show({ panel: 'order', usingPad: true })
  send(2)
  press(2, 1)
  assert.deepEqual(hints, [1])
  send(2)
  press(2, 3)
  assert.deepEqual(actions.at(-1), ['details', 1, 2])
  show({ panel: 'power' })
  send(1)
  press(1, 0)
  assert.deepEqual(actions.at(-1), ['select', 0, 1])
})

test('HOME-07 canceling, suspending or closing a game clears earlier input priority', () => {
  for (const phase of ['loading', 'playing', 'stopping']) {
    for (const pad of [false, true]) {
      const { hub, show, press, send, actions, hints, at } = fixture()
      if (pad) {
        press(1, 0)
        send(1)
        assert.deepEqual(actions.pop(), ['select', 0, 1])
      } else hub.desktop(false)
      at(50)
      show({ panel: phase, playing: phase === 'playing' })
      at(345)
      show({ panel: null, playing: false, usingPad: true })
      at(404)
      press(2, 13)
      assert.deepEqual(actions, [['down', 1, 2]])
      assert.deepEqual(hints, [])
    }
  }
})

test('HOME-07 changing seats preserves the first seat’s original deadline', () => {
  for (const swap of [false, true]) {
    const { hub, show, press, send, add, drop, actions, at } = fixture()
    press(1, 0)
    send(1)
    at(600)
    show({ panel: 'order', usingPad: true })
    if (swap) assert.ok(hub.move(1, 0))
    else {
      drop(1)
      press(2, 13)
      send(2)
      assert.deepEqual(actions.pop(), ['down', 1, 2])
      add(3)
    }
    const second = hub.seats.slots[1]
    at(1999)
    press(second, 13)
    send(second)
    assert.deepEqual(actions, [['select', 0, 1]])
    at(2000)
    press(second, 13)
    assert.deepEqual(actions.at(-1), ['down', 1, second])
  }
})

test('PAD-09 opening a Home panel keeps the second player’s shortcut but neutralizes held buttons', () => {
  for (const [elapsed, expected] of [[2300, 'order'], [4099, 'order'], [4100, 'home']]) {
    const { hub, show, at, press, send, hints, actions } = fixture()
    press(1, 15)
    send(1)
    at(100)
    press(2, 14)
    assert.deepEqual(hints, [1])
    at(250)
    press(1, 0)
    show({ panel: 'controllers', usingPad: true })
    assert.deepEqual(hints, [1])
    at(2250)
    hub.tick()
    press(1, 0)
    press(2, 14)
    assert.deepEqual(actions, [['right', 0, 1], ['select', 0, 1]])
    send(1)
    send(2)
    at(elapsed)
    send(2, { home: true })
    assert.deepEqual(actions.at(-1), [expected, 1, 2])
  }
})

test('PAD-09 focus loss, review, changing players and desktop activity end a pending handoff', () => {
  for (const change of ['inactive', 'review', 'count', 'play', 'desktop']) {
    const { hub, press, send, at, show, actions, hints } = fixture()
    press(1, 15)
    press(2, 14)
    assert.deepEqual(hints, [1])
    if (change === 'inactive') show({ active: false, usingPad: true })
    if (change === 'review') show({ panel: 'packageReview', usingPad: true, allowHandoff: false })
    if (change === 'count') show({ count: 2, usingPad: true })
    if (change === 'play') show({ playing: true, usingPad: true })
    if (change === 'desktop') hub.desktop(true)
    assert.deepEqual(hints, [1, null])
    show({ panel: null, active: true, playing: false, allowHandoff: true })
    send(2)
    at(2001)
    send(2, { home: true })
    assert.deepEqual(actions.at(-1), ['home', 1, 2])
  }
})

test('BUILD-02 checking a guest handoff leaves the desktop runtime uninstalled', async () => {
  assert.equal(typeof require('../src/checks/controllers.cjs').guestHint, 'function')
  await require('../src/checks/snapshot.cjs').snapshot(null, 'playerHint')
  assert.ok(!require.cache[require.resolve('electron')])
})

test('PAD-09 the guest check observes a fresh press, visible hint and release in order', async () => {
  const { guestHint } = require('../src/checks/controllers.cjs')
  const { hub, show, send, press, hints } = fixture()
  show({ panel: 'order' })
  assert.ok(hub.move(1, 0))
  show({ panel: null, playing: true, count: 1 })
  const steps = []
  const overlay = { visible: false }
  await guestHint({ hub, overlay }, (token, mask) => {
    assert.equal(token, 1)
    if (mask) {
      assert.equal(mask, 2)
      setImmediate(() => {
        press(token, 1)
        steps.push('press')
        setImmediate(() => {
          steps.push('visible')
          overlay.visible = true
        })
      })
    } else {
      steps.push('release')
      setImmediate(() => send(token))
    }
  })
  assert.deepEqual(steps, ['press', 'visible', 'release'])
  assert.equal(hub.players[1].gate.state.buttons[1], 0)
  assert.equal(hints.at(-1), 1)
  assert.equal(hub.hintSeat, 1)
})

test('PAD-09 slow card inspection cannot consume the separate handoff window', async () => {
  const { guestHint, prepareHandoff } = require('../src/checks/controllers.cjs')
  for (const elapsed of [100, 4500]) {
    const { hub, show, send, add, drop, press, hints, at, actions } = fixture()
    add(3)
    add(4)
    show({ panel: 'order' })
    assert.ok(hub.move(1, 0))
    show({ panel: null, playing: true, count: 1 })
    const overlay = { get visible() { return hub.hintSeat === 1 && hub.now() < hub.hintUntil } }
    const input = (token, mask) => mask ? press(token, 1) : send(token)
    await guestHint({ hub, overlay }, input)
    at(elapsed)
    assert.equal(overlay.visible, elapsed < 4000)
    const counts = []
    await prepareHandoff({ hub, overlay }, count => {
      counts.push(count)
      show({ count })
      return true
    })
    assert.deepEqual(counts, [2, 1])
    assert.equal(overlay.visible, false)
    assert.deepEqual(hints, [1, null])
    await guestHint({ hub, overlay }, input)
    drop(4)
    assert.ok(overlay.visible)
    assert.equal(hub.hintUntil, elapsed + 4000)
    assert.deepEqual(hints, [1, null, 1])
    send(1, { home: true })
    assert.deepEqual(actions.pop(), ['order', 1, 1])
  }
})

test('PAD-09 a guest has one four-second Home shortcut and seven-second hint cooldown', () => {
  const { hub, show, send, at, actions, hints } = fixture()
  show({ playing: true, count: 1 })
  const nudge = () => { send(2, { axes: [0, 0, .55, 0] }); send(2) }
  nudge()
  at(4001)
  send(2, { home: true })
  assert.deepEqual(actions.pop(), ['home', 1, 2])
  at(6999)
  nudge()
  assert.deepEqual(hints, [1])
  at(7000)
  nudge()
  assert.deepEqual(hints, [1, 1])
  at(10999)
  send(2, { home: true })
  assert.deepEqual(actions.pop(), ['order', 1, 2])
  assert.equal(hints.at(-1), null)
  assert.equal(hub.move(1, 0), false)
})

test('PAD-09 navigation after a hint expires keeps the original seven-second cooldown', () => {
  for (const change of ['desktop', 'pointer', 'accepted', 'disconnect']) {
    const { hub, at, press, send, hints, drop, add } = fixture()
    const tap = token => { press(token, 15); send(token) }
    tap(1)
    tap(2)
    at(4100)
    if (change === 'desktop' || change === 'pointer') hub.desktop(change === 'pointer')
    if (change === 'accepted') tap(2)
    if (change === 'disconnect') { drop(2); add(2) }
    at(5400)
    tap(1)
    at(6999)
    tap(2)
    assert.deepEqual(hints.filter(index => index !== null), [1], change)
    at(7000)
    tap(2)
    assert.deepEqual(hints.filter(index => index !== null), [1, 1], change)
  }
})

test('PAD-09 clearing a live hint or entering play lets a new guest request through', () => {
  for (const elapsed of [3999, 4100]) {
    const { hub, at, press, send, hints, show } = fixture()
    press(1, 15)
    send(1)
    press(2, 15)
    send(2)
    at(elapsed)
    if (elapsed < 4000) {
      hub.desktop(false)
      at(5100)
      press(1, 15)
      press(2, 15)
    } else {
      show({ playing: true, count: 1 })
      send(2, { axes: [.55, 0, 0, 0] })
    }
    assert.deepEqual(hints, [1, null, 1])
  }
})

test('PAD-09 a different controller leaving keeps the shortcut on the requesting seat', () => {
  for (const other of [1, 3]) {
    const { add, drop, send, at, actions, paints, nudge } = delayedHint()
    add(3)
    nudge()
    at(120)
    drop(other)
    at(250)
    assert.ok(paints[0]())
    at(4249)
    send(2, { home: true })
    assert.deepEqual(actions.pop(), ['order', 1, 2])
  }
})

test('PAD-09 a waiting controller inherits neither the shortcut nor its cooldown', () => {
  const { hub, add, drop, send, actions, paints, nudge } = delayedHint()
  add(3)
  add(4)
  add(5, 2)
  nudge()
  drop(2)
  assert.equal(paints[0](), false)
  assert.equal(hub.players[1].token, 5)
  send(5, { home: true })
  assert.deepEqual(actions.pop(), ['home', 1, 5])
  send(5)
  send(5, { axes: [.55, 0, 0, 0] })
  assert.equal(paints.length, 2)
  assert.ok(paints[1]())
})

test('PAD-09 unrelated disconnects leave each seat’s seven-second cooldown in place', () => {
  const { show, at, send, drop, add, hints } = fixture()
  show({ playing: true, count: 1 })
  add(3)
  const signal = token => {
    send(token, { axes: [.55, 0, 0, 0] })
    send(token)
  }
  signal(2)
  at(500)
  signal(3)
  drop(1)
  at(6999)
  signal(2)
  assert.deepEqual(hints, [1, 2])
  at(7000)
  signal(2)
  signal(3)
  assert.deepEqual(hints, [1, 2, 1])
  at(7500)
  signal(3)
  assert.deepEqual(hints, [1, 2, 1, 2])
})

function delayedHint() {
  const controls = fixture()
  const paints = []
  controls.hub.callbacks.hint = (index, shown) => { if (index !== null) paints.push(shown) }
  controls.show({ playing: true, count: 1 })
  const nudge = () => { controls.send(2, { axes: [0, 0, .55, 0] }); controls.send(2) }
  return { ...controls, paints, nudge }
}

test('PAD-09 the Home shortcut lasts for the entire visible hint after a slow first paint', () => {
  const { hub, send, at, actions, paints, nudge } = delayedHint()
  nudge()
  at(700)
  assert.ok(paints[0]())
  at(4699)
  send(2, { home: true })
  assert.deepEqual(actions.pop(), ['order', 1, 2])
  assert.equal(hub.hintSeat, undefined)
})

test('PAD-09 only a current hint can restart its timer and seven-second cooldown', () => {
  const { hub, send, at, actions, paints, nudge } = delayedHint()
  nudge()
  hub.clearHint()
  nudge()
  at(700)
  assert.ok(paints[1]())
  at(900)
  assert.equal(paints[0](), false)
  assert.equal(paints[1](), false)
  at(4700)
  send(2, { home: true })
  assert.deepEqual(actions.pop(), ['home', 1, 2])
  send(2)
  at(7699)
  nudge()
  assert.equal(paints.length, 2)
  at(7700)
  nudge()
  assert.equal(paints.length, 3)
})

test('PAD-17 reject malformed, stale and excessive effects and never replay preempted delay', async () => {
  const outputs = []
  const motor = new Motor(async (...args) => { outputs.push(args); return true })
  const valid = { id: motor.device.id, index: 1, effect: menuEffect('cover') }
  const raw = object => rumbleRequest(JSON.stringify(object))
  assert.deepEqual(raw(valid), valid)
  for (const field of [{ index: -1 }, { index: 4 }, { index: '1' }, { id: '' }, { extra: null },
    { id: 'a'.repeat(1500) }, { effect: null }, { effect: [] }]) assert.equal(raw({ ...valid, ...field }), undefined)
  for (const field of [{ duration: 5001 }, { startDelay: true }, { strongMagnitude: 1.1 },
    { weakMagnitude: -1 }, { duration: -1 }, { startDelay: 5001 }, { duration: '10' }]) {
    assert.equal(raw({ ...valid, effect: { ...valid.effect, ...field } }), undefined)
  }
  const pending = motor.play({ ...valid.effect, startDelay: 5 })
  const silent = motor.play({ ...valid.effect, duration: 0 })
  assert.equal(await pending, false)
  assert.equal(await silent, true)
  await wait(12)
  assert.deepEqual(outputs, [])
  assert.equal(await motor.play({ ...valid.effect, duration: 2, strongMagnitude: 1, weakMagnitude: .5 }), true)
  assert.deepEqual(outputs, [[65535, 32768, 2], [0, 0, 0]])
  assert.equal(await new Motor(async () => false).play(valid.effect), false)
})

test('PAD-18 reduce, disconnect, suspend, seat replacement and late replies revoke pending motor ownership', async () => {
  const { hub, show, motors, add, drop } = fixture()
  const request = { index: 1, id: hub.frames()[1].rumble.id, effect: { ...menuEffect('tick'), duration: 5000 } }
  assert.equal(await hub.rumble(request), false)
  show({ playing: true })
  let reply = hub.rumble(request)
  show({ count: 1 })
  assert.equal(await reply, false)
  assert.equal(await hub.rumble(request), false)
  assert.equal(motors.length, 2)
  assert.deepEqual(motors.at(-1), [2, 0, 0, 0])
  show({ count: 2 })
  reply = hub.rumble(request)
  drop(2)
  add(3, 2)
  assert.equal(await reply, false)
  assert.equal(await hub.rumble(request), false)
  assert.notEqual(request.id, hub.frames()[1].rumble.id)
  const next = { ...request, id: hub.frames()[1].rumble.id }
  reply = hub.rumble(next)
  show({ playing: false })
  assert.equal(await reply, false)
  assert.deepEqual(motors.at(-1), [3, 0, 0, 0])
  await wait(10)
  assert.equal(motors.length, 6)
})

test('MENU-09 a Pro OS alias scales only the menu cue without claiming a calibrated actuator', () => {
  const { hub, motors } = fixture()
  hub.event({ kind: 'add', token: 3, key: 3, fallback: 'teleos.switch-pro', switchLayout: true, rumble: true })
  hub.event({ kind: 'add', token: 4, key: 4, fallback: 'example.pro', switchLayout: true, rumble: true })
  hub.pulse(2, 3, 'select')
  hub.pulse(3, 4, 'select')
  assert.deepEqual(motors, [[3, 2097, 1180, 18], [4, 5243, 2949, 24]])
  assert.equal(hub.frames()[2].rumble.profile, 'system')
  hub.clear()
})

test('MENU-09 feedback targets the acting player and rate limits each connection independently', async () => {
  const { hub, show, at, motors } = fixture()
  assert.deepEqual(['tick', 'cover', 'select', 'back'].map(cue => menuEffect(cue).duration), [13, 18, 24, 21])
  assert.deepEqual(['tick', 'cover', 'select', 'back'].map(cue => menuEffect(cue, true).duration), [10, 14, 18, 16])
  hub.pulse(0, 2, 'tick')
  hub.pulse(1, 2, 'tick')
  at(74)
  hub.pulse(1, 2, 'cover')
  hub.pulse(0, 1, 'cover')
  assert.deepEqual(motors.map(m => m[0]), [2, 1])
  at(75)
  hub.pulse(1, 2, 'back')
  show({ haptics: false })
  at(200)
  hub.pulse(0, 1, 'tick')
  assert.deepEqual(motors.filter(m => m[3]).map(m => m[3]), [13, 18, 21])
  show({ playing: true })
  assert.equal(await hub.rumble({ index: 0, id: hub.frames()[0].rumble.id, effect: menuEffect('tick') }), true)
})

test('HOST-05 held Select cannot cross the Power prompt, even after the repeat delay', () => {
  const { hub, show, send, press, at, actions } = fixture()
  press(1, 0)
  show({ panel: 'power', usingPad: true })
  at(900)
  hub.tick()
  press(1, 0)
  send(1)
  assert.deepEqual(actions, [['select', 0, 1]])
  press(1, 0)
  assert.deepEqual(actions, [['select', 0, 1], ['select', 0, 1]])
})
