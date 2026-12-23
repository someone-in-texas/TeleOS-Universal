'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { initialSize, layout, toolbarCommand, barURL } = require('../src/console/window.cjs')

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
