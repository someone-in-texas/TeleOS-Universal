'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { initialSize, layout, noticeFrame, toolbarCommand, barURL, DisplayRequests } = require('../src/console/window.cjs')

test('HOST-02 settle delayed, refused, interrupted and superseded display requests from actual window state', async () => {
  const calls = [], timers = []
  let full = false, refuse = false
  const host = {
    run: fn => fn(),
    window: {
      isFullScreen: () => full,
      isDestroyed: () => false,
      setFullScreen(value) {
        assert.equal(value, !full)
        if (refuse) throw new Error('Unavailable')
      }
    },
    async display(value, changing = false) {
      calls.push([value, changing, !changing && requests.finish(value)])
    }
  }
  const requests = new DisplayRequests(host, (fn, ms) => { assert.equal(ms, 2500); timers.push(fn) })
  await requests.toggle()
  await requests.toggle()
  assert.deepEqual(calls, [[false, true, false]])
  full = true
  await host.display(true)
  await requests.toggle()
  await timers[0]()
  assert.equal(calls.length, 3)
  await timers[1]()
  assert.deepEqual(calls.at(-1), [true, false, true])
  refuse = true
  await requests.toggle()
  assert.deepEqual(calls.at(-1), [true, false, true])
  assert.equal(requests.pending, null)
  refuse = false
  await requests.toggle()
  full = false
  await timers.at(-1)()
  assert.deepEqual(calls.at(-1), [false, false, false])
  const before = calls.length
  for (const flag of ['sheetOpen', 'smoke', 'ending']) {
    host[flag] = true
    await requests.toggle()
    host[flag] = false
  }
  assert.equal(calls.length, before)
})

test('HOST-01 initial window size respects the work area, aspect and minimums', () => {
  assert.deepEqual(initialSize({ width: 3840, height: 2160 }), { width: 1440, height: 810 })
  assert.deepEqual(initialSize({ width: 800, height: 480 }), { width: 850, height: 510 })
  assert.deepEqual(initialSize({ width: 1500, height: 740 }), { width: 1117, height: 629 })
  assert.deepEqual(initialSize({ width: 1200, height: 800 }), { width: 1056, height: 594 })
})

test('HOST-01 preserve all game pixels below native controls, scale the usable area and center Home', () => {
  const size = [1440, 810]
  const mac = layout(size, true, false, true, 720)
  assert.deepEqual(mac.game, { x: 0, y: 28, width: 1440, height: 782 })
  assert.equal(mac.zoom, 782 * 16 / 9 / 720)
  assert.deepEqual(mac.edge, { x: 649, y: 32, width: 142, height: 42 })
  assert.deepEqual(mac.reader, { x: 0, y: 0, width: 1440, height: 84 })
  for (const [host, full] of [[true, true], [false, false], [false, true]]) {
    const controls = layout(size, host, full, true, 720, 'Ctrl+Alt+Shift+Z')
    assert.equal(controls.game.y, 0)
    assert.equal(controls.zoom, 2)
    assert.equal(controls.edge.y, 4)
    assert.ok(controls.edge.width > 200)
    assert.equal(layout(size, host, full, true, 100).zoom, 4)
    assert.equal(layout(size, host, full, false, 100).zoom, 1)
    assert.equal(layout(size, host, full, true, 3000).zoom, 1)
    assert.equal(layout(size, host, full, true, 0).zoom, 1)
  }
})

test('an action belongs to one current toolbar generation, frame and mode', () => {
  const frame = { url: barURL }
  const contents = { mainFrame: frame, isDestroyed: () => false, getURL: () => barURL }
  const call = (args, overrides, mode = 'reader') => toolbarCommand(contents,
    { sender: contents, senderFrame: frame, ...overrides }, args, 5, mode)
  for (const key of ['home', 'back', 'play', 'reload']) assert.equal(call([5, key]), key)
  assert.equal(call([5, 'home'], {}, 'game'), 'home')
  assert.equal(call([5, 'play'], {}, 'game'), undefined)
  for (const args of [[6, 'home'], [5, 'play', null], [5, {}], ['5', 'home'], [5, 'quit'], [], [5, 'open']]) {
    assert.equal(call(args), undefined)
  }
  assert.equal(call([5, 'home'], { sender: {} }), undefined)
  assert.equal(call([5, 'home'], { senderFrame: { ...frame } }), undefined)
  frame.detached = true
  assert.equal(call([5, 'home']), undefined)
  frame.detached = false
  frame.url = 'teleos://example.test/game.html'
  assert.equal(call([5, 'home']), undefined)
})

function firstPopup() {
  const { EventEmitter } = require('node:events')
  const { Notice } = require('../src/console/notice.cjs')
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    contentView: new EventEmitter(),
    getContentBounds: () => ({ x: 45, y: 80, width: 1440, height: 810 })
  })
  const notice = new Notice({ window, menu: { phase: 'home' } })
  const paints = [], shown = []
  let closed = false, message, bounds
  notice.inline = false
  notice.firstPaint = true
  notice.surface = {
    webContents: {
      isDestroyed: () => closed,
      getURL: () => 'teleos-lab://home/notice.html',
      send(name, info) {
        assert.equal(name, 'notice:view')
        message = info?.text
      },
      executeJavaScriptInIsolatedWorld(world, scripts) {
        assert.equal(world, 1003)
        assert.equal(scripts.length, 1)
        assert.ok(message && bounds)
        const paint = Promise.withResolvers()
        paints.push(paint)
        return paint.promise
      }
    },
    isDestroyed: () => closed,
    setBounds(value) { bounds = value },
    showInactive() { shown.push(message) },
    hide() {},
    destroy() { closed = true }
  }
  return { notice, paints, shown }
}

test('PHOTO-02 show only the latest X11 receipt after its first paint and reuse the popup', async t => {
  const { notice, paints, shown } = firstPopup()
  t.after(() => notice.close())
  const first = notice.show({ text: 'First', success: true })
  await Promise.resolve()
  const next = notice.show({ text: 'Replacement', success: true })
  await Promise.resolve()
  assert.equal(paints.length, 2)
  assert.ok(!notice.visible)
  assert.deepEqual(shown, [])
  paints[0].resolve(true)
  await first
  assert.deepEqual(shown, [])
  paints[1].resolve(true)
  await next
  notice.hide()
  await notice.show({ text: 'Later', success: true })
  assert.deepEqual(shown, ['Replacement', 'Later'])
  assert.equal(paints.length, 2)
})

test('PHOTO-02 a canceled X11 receipt stays hidden even if its first paint arrives', async () => {
  for (const action of ['hide', 'close', 'sound']) {
    const { notice, paints, shown } = firstPopup()
    const first = notice.show({ text: 'Screenshot saved', success: true })
    await Promise.resolve()
    if (action === 'sound') await notice.show({ text: '', success: true, sound: true })
    else notice[action]()
    paints[0].resolve(true)
    await first
    assert.deepEqual(shown, [])
    assert.equal(notice.visible, false)
    if (action !== 'close') notice.close()
  }
})

test('S06 imports share the screenshot position and clear after four seconds or a newer receipt', async t => {
  const { saveHint } = require('../src/console/notice.cjs')
  const { notice, shown } = firstPopup()
  t.after(() => notice.close())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  notice.firstPaint = false
  notice.host.menu = { phase:'playing', full:true }
  assert.deepEqual(saveHint(1), { kind:'save', success:true, text:'1 save imported', detail:'Original kept' })
  assert.deepEqual(saveHint(3), { kind:'save', success:true, text:'3 saves imported', detail:'Originals kept' })
  await notice.show(saveHint(1))
  assert.equal(notice.currentKind, 'save')
  assert.deepEqual(notice.bounds(), noticeFrame(notice.parent.getContentBounds(), 'capture'))
  t.mock.timers.tick(3999)
  assert.ok(notice.visible)
  t.mock.timers.tick(1)
  assert.ok(!notice.visible)
  await notice.show(saveHint(3))
  await notice.show({ text:'Screenshot saved', success:true })
  assert.equal(notice.currentKind, 'capture')
  await notice.show(saveHint(1))
  t.mock.timers.tick(1600)
  assert.ok(notice.visible && notice.currentKind === 'save')
  assert.deepEqual(shown,['1 save imported','3 saves imported','Screenshot saved','1 save imported'])
})

test('HOST-08 an unavailable first paint does not suppress the warning', async t => {
  const { notice, paints, shown } = firstPopup()
  t.after(() => notice.close())
  notice.kind = 'power'
  const first = notice.show({ text: 'Controller battery low' })
  await Promise.resolve()
  paints[0].reject(new Error('No renderer acknowledgement'))
  await first
  assert.deepEqual(shown, ['Controller battery low'])
})

test('HOST-07 host warnings give the percentage and charging step for the current desktop', () => {
  const { batteryHint } = require('../src/console/notice.cjs')
  for (const percent of [0, 14]) {
    const reading = { kind: 'host', percent, until: 7000 }
    assert.deepEqual(batteryHint(reading, true), {
      text: 'Mac battery low · ' + percent + '%', detail: 'Connect your Mac to power.'
    })
    assert.deepEqual(batteryHint(reading, false), {
      text: 'Battery low · ' + percent + '%', detail: 'Connect your computer to power.'
    })
  }
})

test('HOST-08 and PAD-09 name the seat in the warning and show how to reach Change Order', () => {
  const { batteryHint, playerHint } = require('../src/console/notice.cjs')
  for (let seat = 0; seat < 4; seat++) {
    const heading = 'Player ' + (seat + 1) + '  ·  '
    assert.deepEqual(batteryHint({ kind: 'pad', index: seat, token: 40, until: 7000 }), {
      seat, text: heading + 'Battery critical', detail: 'Plug in this controller to charge it.'
    })
    assert.deepEqual(playerHint(seat), {
      seat, text: heading + 'Switch to Player 1', detail: 'Home › Controllers › Change Order', success: true
    })
  }
})

test('HOST-07 a warning leaves room for the Mac title bar or Home header and follows full screen', t => {
  const { notice } = firstPopup()
  t.after(() => notice.close())
  notice.kind = 'power'
  notice.host.menu.mac = true
  notice.host.bounds = () => layout([1440, 810], true, false)
  assert.deepEqual(notice.bounds(), noticeFrame({ x: 45, y: 108, width: 1440, height: 782 }, 'power'))
  notice.belowHeader = true
  assert.deepEqual(notice.bounds(), noticeFrame(notice.parent.getContentBounds(), 'power', true))
  notice.belowHeader = false
  notice.host.menu.full = true
  assert.deepEqual(notice.bounds(), noticeFrame(notice.parent.getContentBounds(), 'power'))
})

test('PHOTO-02 keep receipts, player hints and power warnings in separate views inside the window', () => {
  const frame = { x: -500, y: 240, width: 1440, height: 810 }
  assert.deepEqual(noticeFrame(frame, 'capture'), { x: -472, y: 266, width: 350, height: 78 })
  assert.deepEqual(noticeFrame(frame, 'player'), { x: -7, y: 907, width: 454, height: 90 })
  assert.deepEqual(noticeFrame(frame, 'power', true), { x: 458, y: 357, width: 454, height: 90 })
  assert.deepEqual(noticeFrame(frame, 'power'), { x: 458, y: 268, width: 454, height: 90 })
  for (const [width, height] of [[850, 510], [1152, 648], [1536, 864], [2160, 3840], [3840, 2160]]) {
    for (const kind of ['capture', 'player', 'power']) for (const below of [false, true]) {
      const [first, other] = [false, true].map(side => noticeFrame({ x: 0, y: 0, width, height }, kind, below, side))
      assert.deepEqual(other, { ...first, y: height - first.y - first.height })
      assert.ok(Math.abs(first.y - other.y) > first.height)
      for (const view of [first, other]) {
        assert.ok(view.x >= 0 && view.x + view.width <= width)
        assert.ok(view.y >= 0 && view.y + view.height <= height)
      }
    }
  }
})
