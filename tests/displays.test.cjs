'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { constrain, movable, watchDisplays, showConsole } = require('../src/console/displays.cjs')

const main = { x: 0, y: 24, width: 1440, height: 850 }
const tv = { x: -1920, y: -170, width: 1920, height: 1080 }
const game = { x: -1810, y: -160, width: 1300, height: 900 }
const restored = { x: 70, y: 24, width: 1300, height: 850 }

test('HOST-03 keep a window on its display and return from a removed or mirrored TV', () => {
  assert.deepEqual(constrain(game, [main, tv]), game)
  assert.deepEqual(constrain(game, [main]), restored)
  assert.deepEqual(constrain(game, [main, main]), restored)
  const span = { x: -700, y: 40, width: 1200, height: 700 }
  assert.deepEqual(constrain(span, [main, tv]), { ...span, x: -1200 })
  assert.deepEqual(constrain({ ...span, x: -500 }, [main, tv]), { ...span, x: 0 })
  assert.deepEqual(constrain({ ...span, x: -600 }, [main, tv]), { ...span, x: 0 })
  const rotated = { x: 300, y: -1200, width: 850, height: 1120 }
  assert.deepEqual(constrain({ ...game, x: 350, y: -550 }, [main, rotated]), { x: 300, y: -980, width: 850, height: 900 })
  assert.deepEqual(constrain(game, [{ ...main, width: 800, height: 480 }]), { ...main, width: 850, height: 510 })
})

test('HOST-03 damaged preferences, transient empty display sets and display metadata cannot affect placement', () => {
  assert.equal(constrain(game, []), undefined)
  for (const bad of [null, [], {}, 'primary', { ...main, width: -1 }, { ...main, y: 0.01 },
    { ...game, width: 0 }, { ...main, x: Infinity }, { ...game, height: 65537 }]) {
    assert.equal(constrain(bad, [main]), undefined)
    assert.equal(constrain(main, [bad]), undefined)
  }
  assert.deepEqual(constrain({ ...game, name: 'ignored' }, [{ ...tv, scaleFactor: 2 }]), game)
  for (const area of [tv, main, { x: 8, y: -9200, width: 3840, height: 2160 }]) {
    for (let x = -2890; x <= 3420; x += 130) for (let y = -1020; y <= 3140; y += 131) {
      const fitted = constrain({ ...game, x, y }, [area])
      assert.ok(fitted.x >= area.x && fitted.x + fitted.width <= area.x + area.width)
      assert.ok(fitted.y >= area.y && fitted.y + fitted.height <= area.y + area.height)
      assert.deepEqual(constrain(fitted, [area]), fitted)
    }
  }
})

function fixture(t, move = true, desktop = '') {
  let bounds = main
  const timers = [], records = [], moves = [], events = []
  const displays = [main, tv]
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({ workArea: main }),
    getAllDisplays: () => displays.map(workArea => ({ workArea }))
  })
  const power = new EventEmitter()
  const window = Object.assign(new EventEmitter(), {
    contentView: new EventEmitter(),
    isDestroyed: () => window.destroyed, isMinimized: () => window.minimized,
    isMaximized: () => window.maximized, isFullScreen: () => window.full,
    getBounds: () => bounds,
    getNormalBounds: () => ({ ...bounds, label: 'private' }),
    setBounds(value) {
      assert.ok(!window.minimized && !window.maximized && !window.full && !window.destroyed && !host.sheetOpen)
      moves.push(value)
      bounds = value
    }
  })
  const storage = { values: { windowBounds: game }, write() { records.push(storage.values.windowBounds) } }
  const host = { window, storage, sheetRevision: 0, serial: 0, navigation: 0, run: fn => fn(),
    resize() { events.push('resize') }, present() { events.push('present') } }
  const watcher = watchDisplays(host, screen, power, {
    move, desktop, schedule(fn, ms) { assert.equal(ms, 160); timers.push(fn) }
  })
  t.after(watcher.close)
  return { host, storage, displays, window, power, screen, watcher, timers, records, moves, events }
}

test('HOST-03 coalesce scale and removal, restore normal bounds and reflow after wake', t => {
  const { host, storage, window, screen, displays, power, watcher, timers, records, moves, events } = fixture(t)
  watcher.restore()
  assert.deepEqual(moves, [game])
  displays.pop()
  screen.emit('display-metrics-changed')
  screen.emit('display-removed')
  assert.equal(host.sheetRevision, 2)
  assert.deepEqual(events, [])
  timers.at(-1)()
  assert.deepEqual(moves, [game, restored])
  assert.deepEqual(events, ['resize', 'present'])
  power.emit('resume')
  power.emit('unlock-screen')
  timers.at(-1)()
  assert.deepEqual(moves, [game, restored])
  assert.equal(events.length, 4)
  window.full = true
  watcher.save()
  assert.deepEqual(records, [restored])
  assert.deepEqual(storage.values.windowBounds, restored)
  const stable = storage.values.windowBounds
  storage.write = () => { throw new Error('preferences changed') }
  watcher.save()
  assert.equal(storage.values.windowBounds, stable)
  screen.emit('display-added')
  watcher.close()
  timers.at(-1)()
  for (const source of [screen, power, window]) assert.deepEqual(source.eventNames(), [])
  assert.equal(events.length, 4)
})

test('HOST-03 defer modal and transitional relocation and reflow maximized and full screen views in place', t => {
  for (const flag of ['sheetOpen', 'transitioning', 'minimized', 'maximized', 'full']) {
    const { host, window, screen, displays, watcher, moves, timers, events } = fixture(t)
    watcher.restore()
    displays.pop()
    const owner = ['sheetOpen', 'transitioning'].includes(flag) ? host : window
    owner[flag] = true
    screen.emit('display-removed')
    timers.at(-1)()
    assert.deepEqual(moves, [game])
    assert.equal(events.length, ['full', 'maximized'].includes(flag) ? 2 : 0)
    owner[flag] = false
    if (owner === window) window.emit({ minimized: 'restore', maximized: 'unmaximize', full: 'leave-full-screen' }[flag])
    watcher.settle()
    assert.deepEqual(moves, [game, restored])
    window.destroyed = true
    screen.emit('display-added')
    watcher.settle()
    assert.equal(moves.length, 2)
  }
})

test('HOST-03 let Wayland manage placement while maintaining display refresh and cleanup', t => {
  assert.equal(movable('linux', { WAYLAND_DISPLAY: 'wayland-0' }), false)
  assert.equal(movable('linux', { XDG_SESSION_TYPE: 'wayland' }), false)
  assert.equal(movable('linux', { XDG_SESSION_TYPE: 'x11' }), true)
  assert.equal(movable('darwin', {}), true)
  const { watcher, window, screen, moves, timers, events, records } = fixture(t, false)
  window.getBounds = window.getNormalBounds = () => assert.fail('No global coordinates')
  watcher.restore()
  screen.emit('display-metrics-changed')
  timers.at(-1)()
  watcher.save()
  assert.deepEqual(events, ['resize', 'present'])
  assert.deepEqual(moves, [])
  assert.deepEqual(records, [])
})

test('HOST-03 ask Wayland to shrink an oversized window on a smaller work area without moving it', t => {
  const { watcher, window, displays, timers, events, records } = fixture(t, false)
  const small = { x: 1600, y: 0, width: 1280, height: 720 }
  displays.push(small)
  let size = [1359, 832]
  const requests = []
  window.getBounds = window.getNormalBounds = () => assert.fail('No global coordinates')
  window.getSize = () => size
  window.getContentSize = () => [size[0], size[1] - 67]
  window.setSize = (...pair) => {
    requests.push(pair)
    size = pair
  }

  // A display that disappeared during the move and a fabricated size
  // cannot change the frame. The compositor retains global placement.
  watcher.workArea(1041, 628)
  watcher.workArea(1280, 720)
  displays.pop()
  watcher.settle()
  assert.deepEqual(requests, [])
  displays.push(small)
  watcher.workArea(1280, 720)
  assert.deepEqual(requests, [])
  timers.at(-1)()
  assert.deepEqual(requests, [[1087, 679]])
  assert.deepEqual(events.slice(-2), ['resize', 'present'])
  watcher.workArea(1280, 720)
  watcher.workArea(1440, 850)
  watcher.settle()
  assert.equal(requests.length, 1)
  watcher.save()
  assert.deepEqual(records, [])
})

test('HOST-03 keep Wayland in charge of full screen, minimized windows, dialogs and refused requests', t => {
  const { host, watcher, window, displays, screen, events } = fixture(t, false)
  displays.push({ x: 1600, y: 0, width: 1280, height: 720 })
  window.getSize = () => [925, 830]
  window.getContentSize = () => [925, 763]
  const requested = []
  window.setSize = (...size) => {
    requested.push(size)
    throw new Error('compositor declined')
  }
  watcher.workArea(1280, 720)
  host.transitioning = true
  watcher.settle()
  host.transitioning = false
  host.sheetOpen = true
  watcher.settle()
  host.sheetOpen = false
  window.minimized = true
  watcher.settle()
  assert.deepEqual(events, [])

  window.minimized = false
  window.full = true
  watcher.settle()
  window.full = false
  window.maximized = true
  window.emit('leave-full-screen')
  watcher.settle()
  assert.deepEqual(requested, [])
  window.maximized = false
  window.emit('unmaximize')
  watcher.settle()
  watcher.settle()
  assert.deepEqual(requested, [[925, 679]])
  assert.deepEqual(events.slice(-2), ['resize', 'present'])

  watcher.close()
  watcher.workArea(1440, 850)
  screen.emit('display-metrics-changed')
  watcher.settle()
  assert.equal(requested.length, 1)
})

function detachDuringPlay(t, desktop = 'sway', output = main) {
  const state = fixture(t, false, desktop)
  const { host, watcher, window, displays, screen } = state
  const seen = []
  host.active = true
  host.menu = { phase: 'playing' }
  window.getSize = () => [920, 600]
  window.getBounds = window.getNormalBounds = () => assert.fail('No global coordinates')
  window.isFocused = () => host.active
  window.isVisible = () => !window.hidden
  window.hide = () => seen.push('hide')
  window.show = () => seen.push('show')
  watcher.workArea(main.width, main.height)
  watcher.settle()
  window.full = true
  displays.splice(displays.indexOf(output), 1)
  screen.emit('display-removed', {}, { workArea: output })
  watcher.workArea(displays[0].width, displays[0].height)
  watcher.settle()
  assert.deepEqual(seen, [])
  window.full = false
  window.emit('leave-full-screen')
  return { ...state, seen }
}

test('HOST-03 on Sway ask for fresh placement once when Home shrinks on a smaller output', t => {
  function moving({ desktop = 'sway', phase = 'home', active = true, fits = false } = {}) {
    const { host, window, watcher, power } = fixture(t, false, desktop)
    const requests = []
    host.active = active
    host.menu = { phase }
    window.isFocused = () => active
    window.isVisible = () => true
    // A compositor can decline the new size and repeat the same metrics.
    window.getSize = () => fits ? [980, 680] : [1650, 928]
    window.getContentSize = () => [1650, 900]
    window.setSize = () => requests.push('resize')
    window.hide = () => requests.push('hide')
    window.show = () => requests.push('show')
    const report = area => {
      watcher.workArea(area.width, area.height)
      watcher.settle()
    }
    report(tv)
    assert.deepEqual(requests, [])
    report(main)
    power.emit('resume')
    watcher.settle()
    report(main)
    return requests
  }

  assert.deepEqual(moving(), ['resize', 'hide', 'show', 'resize', 'resize'])
  assert.deepEqual(moving({ fits: true }), [])
  for (const options of [{ desktop: 'GNOME' }, { phase: 'playing' }, { active: false }]) {
    assert.deepEqual(moving(options), ['resize', 'resize', 'resize'])
  }
})

test('HOST-03 on Sway ask for fresh placement once after losing the full-screen output', t => {
  const { watcher, timers, power, seen } = detachDuringPlay(t, 'Wayland:Sway')
  // The full-screen callback runs before the old frame has returned.
  watcher.settle()
  assert.deepEqual(seen, [])
  timers.at(-1)()
  assert.deepEqual(seen, ['hide', 'show'])
  power.emit('resume')
  timers.at(-1)()
  assert.deepEqual(seen, ['hide', 'show'])
})

test('HOST-03 a refused resize cannot prevent a fresh placement on Sway', t => {
  const { window, seen, timers } = detachDuringPlay(t)
  window.getSize = () => [2100, 1200]
  window.getContentSize = () => [2100, 1140]
  window.setSize = () => {
    seen.push('resize')
    throw new Error('size rejected')
  }
  timers.at(-1)()
  assert.deepEqual(seen, ['resize', 'hide', 'show'])
})

test('HOST-03 never remap an unrelated, reconnected, inactive or unavailable window', t => {
  for (const desktop of ['GNOME', 'sway-test', '']) {
    const { seen, timers } = detachDuringPlay(t, desktop)
    timers.at(-1)()
    assert.deepEqual(seen, [])
  }
  const other = detachDuringPlay(t, 'sway', tv)
  other.timers.at(-1)()
  assert.deepEqual(other.seen, [])

  for (const change of [
    s => s.displays.push({ ...main }),
    s => s.displays.pop(),
    s => { s.host.active = false },
    s => { s.window.isFocused = () => false },
    s => { s.window.hidden = true },
    s => { s.window.maximized = true },
    s => { s.window.minimized = true },
    s => { s.host.menu.phase = 'shutdown' },
    s => { s.host.sheetOpen = true },
    s => { s.host.ending = true },
    s => { s.window.destroyed = true },
    s => s.watcher.close()
  ]) {
    const item = detachDuringPlay(t)
    change(item)
    item.timers.at(-1)()
    assert.deepEqual(item.seen, [], String(change))
  }
})

test('HOST-03 follow late menu resizing in both directions without changing window placement', t => {
  const { host, window, watcher, moves, timers } = fixture(t)
  const heights = []
  let height = 792
  host.resize = () => heights.push(height)
  for (const [full, initial, final] of [[true, 973, 1000], [false, 819, 792]]) {
    window.full = full
    height = initial
    window.contentView.emit('bounds-changed')
    height = final
    window.contentView.emit('bounds-changed')
  }
  watcher.close()
  assert.equal(window.contentView.listenerCount('bounds-changed'), 0)
  assert.deepEqual(heights, [973, 1000, 819, 792])
  assert.deepEqual(moves, [])
  assert.deepEqual(timers, [])
})

test('HOST-03 repeated launches restore the saved frame including any native menu', t => {
  for (const extra of [0, 27, 32]) {
    let saved
    for (let i = 0; i < 4; i++) {
      const { host, window, watcher, storage, displays } = fixture(t)
      displays[0] = { x: 0, y: 0, width: 1600, height: 1000 }
      const custom = { x: 50, y: 30, width: 1000, height: 610 }
      storage.values.windowBounds = saved
      let frame = { x: 96, y: 104, width: 1408, height: 792 }
      const expected = saved || { ...frame, height: frame.height + extra }
      let ready = false, shown = false
      host.menus = { sync() { frame = { ...frame, height: frame.height + extra } } }
      window.getNormalBounds = window.getBounds = () => frame
      window.setBounds = next => { frame = next }
      host.displays = watcher
      host.resize = () => { assert.deepEqual(frame, expected); ready = true }
      window.show = () => { assert.ok(ready); shown = true }
      window.isFocused = () => shown
      host.contents = { focus() { assert.ok(shown) } }
      showConsole(host)
      assert.equal(host.active, true)
      if (i === 2) window.setBounds(custom)
      watcher.save()
      saved = storage.values.windowBounds
      assert.deepEqual(saved, i >= 2 ? custom : expected)
    }
  }
})
