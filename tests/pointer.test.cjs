'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.join(__dirname, '../src/console/ui/pointer.js'), 'utf8')

function fixture() {
  const events = {}, sent = []
  const surface = { addEventListener(name, callback) { events[name] = callback } }
  let pending
  const update = vm.runInNewContext(source + '\npointerNavigation(press)', {
    press: key => sent.push(key), document: surface, window: surface,
    setTimeout(fn, ms) { assert.equal(ms, 180); return pending = fn },
    clearTimeout(id) { if (id === pending) pending = undefined }
  })
  const view = { foreground: true, phase: 'home', focus: 'game', pad: false, players: [] }
  const show = fields => update({ ...view, ...fields })
  show()
  const node = {
    dataset: { id: 'game-1' }, getAttribute: () => 'Title', matches: () => true, classList: { contains: () => false },
    closest: selector => selector === '[inert]' ? null : node
  }
  const move = (x = 1) => events.pointermove({ pointerType: 'mouse', target: node, movementX: x, timeStamp: 10 })
  let time = 0
  function scroll(deltaX, deltaY, extra = {}) {
    let canceled = false
    events.wheel({ deltaX, deltaY, timeStamp: time += 10, preventDefault() { canceled = true }, ...extra })
    return canceled
  }
  return { show, move, scroll, events, node, sent, dwell: () => pending?.(), rest: () => { time += 150 } }
}

test('HOME-06 only a moving mouse can begin a dwell, and a reused card or controller cannot inherit one', () => {
  const { show, node, move, dwell, events, sent } = fixture()
  move(0)
  dwell()
  assert.deepEqual(sent, [])
  move()
  assert.deepEqual(sent, [])
  dwell()
  assert.deepEqual(sent, ['hover-game-1'])
  for (const interrupt of [
    () => show({ foreground: false }), () => show({ full: true }), () => show({ focus: 'shop' }),
    () => show({ panel: { key: 'settings' } }), () => show({ pad: true }), () => show({ navigation: 3 }),
    () => show({ phase: 'loading' }), events.resize, events.blur, events.keydown, events.pointerleave,
    () => { node.dataset.id = 'game-2' }
  ]) {
    events.pointerleave()
    show()
    move()
    interrupt()
    dwell()
    assert.deepEqual(sent, ['hover-game-1'])
  }
  show({ pad: true })
  move()
  show({ pad: false })
  dwell()
  assert.deepEqual(sent, ['hover-game-1', 'motion', 'hover-game-2'])
})

test('HOME-06 accumulated pixels, phase, direction changes, line ticks and inertial tails', () => {
  const { scroll, sent, rest } = fixture()
  scroll(0, 49)
  scroll(0, -2)
  scroll(-47, 0)
  scroll(-10, 0, { momentumPhase: 'changed' })
  assert.deepEqual(sent, [])
  scroll(-1, 0)
  scroll(-100, 0)
  assert.deepEqual(sent, ['wheelPrevious'])
  rest()
  scroll(-50, 2)
  scroll(1, 0, { deltaMode: 1 })
  scroll(1, 0, { deltaMode: 1 })
  scroll(0, 1, { hasPreciseScrollingDeltas: false })
  scroll(-55, 2, { phase: 'began' })
  scroll(-50, 0, { phase: 'changed' })
  assert.deepEqual(sent, ['wheelPrevious', 'wheelPrevious', 'wheelNext', 'wheelNext', 'wheelNext',
    'wheelPrevious', 'wheelPrevious'])
})

test('HOME-06 respect panel navigation, zoom and ordinary vertical page scrolling', () => {
  const { scroll, sent, show } = fixture()
  assert.equal(scroll(70, 0, { ctrlKey: true }), false)
  show({ foreground: false })
  assert.equal(scroll(0, 60), false)
  show({ panel: { key: 'stats' } })
  assert.equal(scroll(0, -70), false)
  show({ panel: { key: 'gallery' } })
  assert.equal(scroll(40, 50), true)
  scroll(-60, 30)
  show({ panel: { key: 'browseShop' }, browsing: true })
  scroll(50, -50)
  scroll(50, 40)
  scroll(30, 50)
  assert.deepEqual(sent, ['right', 'left', 'up', 'right', 'down'])
})

test('SHOP-16 scrolling source descriptions and resting over consent cannot change selection', () => {
  const { scroll, sent, show, move, dwell } = fixture()
  show({ panel: { key: 'catalogReview' }, browsing: true })
  for (const region of ['.description', '.developerAddress']) {
    assert.equal(scroll(0, 80, { target: { closest: selector => selector.split(', ').includes(region) } }), false)
  }
  move()
  dwell()
  assert.deepEqual(sent, [])
})
