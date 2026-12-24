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

test('PHOTO-02 keep receipts, player hints and power warnings in separate views inside the window', () => {
  const frame = { x: -500, y: 240, width: 1440, height: 810 }
  assert.deepEqual(noticeFrame(frame, 'capture'), { x: -472, y: 266, width: 350, height: 78 })
  assert.deepEqual(noticeFrame(frame, 'player'), { x: 8, y: 952, width: 425, height: 58 })
  assert.deepEqual(noticeFrame(frame, 'power', true), { x: 576, y: 362, width: 340, height: 58 })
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
