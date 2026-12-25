'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { routeKeys, shortcut } = require('../src/console/keys.cjs')
const { Shortcuts, label, chordFor } = require('../src/console/shortcuts.cjs')
const chord = (key, modifiers = 1) => ({ key, modifiers })

test('SHOP-13 every key press cancels the controller review and stays consumed until release', () => {
  for (const input of [
    { code: 'KeyZ' }, { code: 'KeyG', isComposing: true }, { code: 'Enter' },
    { code: 'ArrowRight', isAutoRepeat: true }, { code: 'KeyK', control: true }
  ]) {
    const home = new EventEmitter()
    const menu = { layer: { key: 'packagePad' } }
    let canceled = 0
    const cancelPad = () => {
      canceled++
      menu.layer = { key: 'listing' }
    }
    routeKeys(home, false, () => 'home', assert.fail, { menu, cancelPad })
    const send = event => {
      let blocked = false
      home.emit('before-input-event', { preventDefault() { blocked = true } }, event)
      assert.equal(blocked, true, event.code)
    }
    send({ type: 'keyUp', code: 'KeyA' })
    assert.equal(canceled, 0)
    send({ type: 'keyDown', ...input })
    assert.equal(canceled, 1)
    send({ type: 'keyDown', code: input.code, isAutoRepeat: true })
    send({ type: 'keyUp', code: input.code })
    assert.equal(canceled, 1)
  }
})

test('HOST-02 a key held during a display change cannot repeat into the new mode', () => {
  const menu = { changing: true }
  const home = new EventEmitter(), keys = []
  routeKeys(home, false, () => 'home', key => keys.push(key), { menu })
  function send(type, isAutoRepeat = false) {
    let blocked = false
    home.emit('before-input-event', { preventDefault() { blocked = true } }, { type, code: 'ArrowDown', isAutoRepeat })
    assert.ok(blocked)
  }
  send('keyDown')
  menu.changing = false
  send('keyDown', true)
  send('keyUp')
  assert.deepEqual(keys, [])
  send('keyDown')
  assert.deepEqual(keys, ['down'])
})

test('HOST-02 keep a game key paired with its release across a display change', () => {
  const menu = {}
  const game = new EventEmitter()
  routeKeys(game, false, () => 'game', () => assert.fail(), { menu })
  function send(type, isAutoRepeat = false) {
    let blocked = false
    game.emit('before-input-event', { preventDefault() { blocked = true } }, { type, code: 'KeyA', isAutoRepeat })
    return blocked
  }
  assert.equal(send('keyDown'), false)
  menu.changing = true
  assert.equal(send('keyDown', true), true)
  menu.changing = false
  assert.equal(send('keyDown', true), true)
  assert.equal(send('keyUp'), false)
})

test('MENU-04 scope Home, reader and panel commands to the appropriate keyboard responder', () => {
  const check = (code, area, panel, extra) => shortcut({ code }, area, true, { layer: { key: panel }, ...extra })
  assert.equal(check('Home', 'game'), 'home')
  assert.equal(check('Home', 'reader'), undefined)
  assert.equal(check('Escape', 'reader'), 'back')
  assert.equal(check('PageUp', 'home', 'gallery'), 'previous')
  assert.equal(check('PageDown', 'home', 'gallery'), 'next')
  assert.equal(check('PageDown', 'home', 'stats'), undefined)
  assert.equal(check('Tab', 'home'), 'down')
  assert.equal(check('Tab', 'home', 'stats'), undefined)
  assert.equal(check('Tab', 'home', 'stats', { onTool: true }), undefined)
  assert.equal(check('Tab', 'home', 'stats', { onTool: true, screenReader: true }), undefined)
  assert.equal(check('Tab', 'home', 'repository', { screenReader: true }), undefined)
  assert.equal(check('Tab', 'game', null, { screenReader: true }), undefined)
  assert.equal(check('Tab', 'home', 'gallery'), 'down')
  assert.equal(check('Tab', 'home', null, { onTool: true }), 'up')
  assert.equal(check('KeyL', 'home', 'controllers'), undefined)
  assert.equal(check('KeyX', 'home', 'logError'), 'details')
  assert.equal(check('KeyX', 'home', 'problem'), undefined)
  assert.equal(check('KeyM', 'home', 'shop', { shopTrack: 'track.mp3' }), 'shopMute')
  assert.equal(check('KeyM', 'home', 'shop'), undefined)
  assert.equal(check('KeyH', 'home', 'stats'), undefined)
})

test('MENU-04 follow typed Home and panel characters across keyboard layouts', () => {
  for (const mac of [true, false]) {
    const from = (code, key, panel, flags) => shortcut({ code, key, ...flags }, 'home', mac, {
      layer: panel && { key: panel }, shopTrack: panel === 'shop' ? 'example.ogg' : null
    })
    // On US Dvorak, the physical P key produces L and the R key produces P.
    assert.equal(from('KeyP', 'l'), 'log')
    assert.equal(from('KeyP', 'L', null, { shift: true }), 'log')
    assert.equal(from('KeyR', 'p'), 'power')
    assert.equal(from('KeyG', 'i', 'controllers'), 'details')
    assert.equal(from('KeyS', 'l', 'controllers'), undefined)
    assert.equal(from('KeyI', 'v'), 'gallery')
    assert.equal(from('KeyI', 's'), 'stats')
    assert.equal(from('KeyI', 'c'), 'controllers')
    assert.equal(from('KeyI', 'g'), 'library')
    assert.equal(from('KeyP', 't', 'stats'), 'today')
    assert.equal(from('KeyP', 'h', 'gallery'), 'hideControls')
    assert.equal(from('KeyP', 'm', 'shop'), 'shopMute')
    assert.equal(from('KeyP', 'x', 'logError'), 'details')
    assert.equal(from('Minus', '['), 'previous')
    assert.equal(from('Equal', ']'), 'next')
    assert.equal(from('BracketRight', '}', null, { shift: true }), undefined)
    assert.equal(from('KeyP', 'Dead'), undefined)
    assert.equal(from('KeyP', 'π'), undefined)
    assert.equal(from('KeyP', 'l', 'repository'), undefined)
    assert.equal(from('KeyP', 'l', null, { isComposing: true }), undefined)
    assert.equal(from('KeyP', 'l', null, { alt: true }), undefined)
    assert.equal(shortcut({ code: 'KeyP', key: 'l' }, 'game', mac), undefined)
    assert.equal(shortcut({ code: 'KeyP', key: 'l' }, 'toolbar', mac), undefined)
    assert.equal(from('ArrowUp', 'ArrowUp'), 'up')
  }
})

test('LOG-01 F6 moves once between log and controls without taking game or document keys', () => {
  for (const mac of [true, false]) {
    const held = new Map(), actions = []
    const reader = new EventEmitter(), toolbar = new EventEmitter()
    const run = action => actions.push(action)
    let editing = false
    routeKeys(reader, mac, () => editing ? null : 'reader', run, { held })
    routeKeys(toolbar, mac, () => 'toolbar', run, { held })
    const send = (target, props = {}) => {
      let consumed = false
      target.emit('before-input-event', { preventDefault() { consumed = true } },
        { code: 'F6', type: 'keyDown', ...props })
      return consumed
    }
    assert.ok(send(reader))
    assert.ok(send(toolbar, { isAutoRepeat: true }))
    assert.ok(send(toolbar, { type: 'keyUp' }))
    assert.ok(send(toolbar, { shift: true }))
    assert.ok(send(reader, { type: 'keyUp' }))
    assert.equal(send(reader, { control: true }), false)
    assert.equal(send(reader, { isComposing: true }), false)
    assert.equal(send(toolbar, { code: 'Tab' }), false)
    assert.equal(send(toolbar, { code: 'Enter' }), false)
    assert.equal(send(reader, { code: 'Tab' }), false)
    editing = true
    assert.equal(send(reader), false)
    for (const area of ['home', 'game']) assert.equal(shortcut({ code: 'F6' }, area, mac), undefined)
    assert.deepEqual(actions, ['logFocus', 'logFocus'])
  }
})

test('LOG-01 the retry dialog owns Tab traversal even when a Home tool was selected', () => {
  for (const mac of [true, false]) {
    for (const onTool of [true, false]) {
      const menu = { onTool, layer: { key: 'logError' } }
      assert.equal(shortcut({ code: 'Tab' }, 'home', mac, menu), 'down')
      assert.equal(shortcut({ code: 'Tab', shift: true }, 'home', mac, menu), 'up')
    }
  }
})

test('MENU-07 consume releases and repeats across focus changes, even while editing or recording', () => {
  const held = new Map()
  const home = new EventEmitter(), game = new EventEmitter()
  const actions = []
  const menu = { recording: true }
  let editing = false
  const run = action => actions.push(action)
  const record = () => { actions.push('recording'); menu.recording = false }
  routeKeys(home, false, () => 'home', run, { menu, held, record })
  routeKeys(game, false, () => editing ? null : 'game', run, { menu, held, record })
  function send(target, code, props = {}) {
    let prevented = false
    target.emit('before-input-event', { preventDefault() { prevented = true } }, { type: 'keyDown', code, ...props })
    return prevented
  }
  assert.ok(send(home, 'KeyQ', { control: true }))
  assert.ok(send(home, 'KeyQ', { control: true, isAutoRepeat: true }))
  assert.ok(send(home, 'KeyQ', { type: 'keyUp' }))
  assert.ok(send(game, 'KeyH', { control: true }))
  assert.ok(send(home, 'KeyH', { isAutoRepeat: true }))
  assert.ok(send(home, 'KeyH', { type: 'keyUp' }))
  assert.ok(send(home, 'ArrowRight'))
  assert.ok(send(home, 'ArrowRight', { isAutoRepeat: true }))
  assert.ok(send(game, 'ArrowRight', { isAutoRepeat: true }))
  editing = true
  assert.ok(send(game, 'ArrowRight', { type: 'keyUp' }))
  assert.equal(send(game, 'KeyH', { control: true }), false)
  assert.equal(send(game, 'KeyH', { type: 'keyUp' }), false)
  assert.deepEqual(actions, ['recording', 'home', 'right', 'right'])
})

test('MENU-06 shortcut recording leaves composition and its editing keys alone', () => {
  const home = new EventEmitter()
  const keys = new Shortcuts(true)
  routeKeys(home, true, () => 'home', assert.fail, {
    menu: { recording: 'home', shortcuts: keys }, held: new Map(), record: assert.fail
  })
  for (const code of ['KeyE', 'Delete', 'Escape', 'Enter']) {
    for (const type of ['keyDown', 'keyUp']) {
      home.emit('before-input-event', { preventDefault: assert.fail }, { type, code, isComposing: true })
    }
  }
  const mark = chord('\u0302')
  assert.equal(keys.assign('home', mark), undefined)
  assert.equal(keys.command({ meta: true, key: mark.key }), 'home')
  assert.equal(keys.command({ meta: true, key: mark.key, isComposing: true }), undefined)
  assert.equal(new Shortcuts(true, keys.overrides()).hint('home'), '⌘\u0302')
})

test('MENU-05 matching defaults and fixed commands on all hosts', () => {
  for (const mac of [true, false]) {
    const bindings = new Shortcuts(mac)
    const cmd = { meta: mac, control: !mac }
    const cases = [
      ['h', 'home'], ['h', 'hide', true], ['k', 'controllers'], ['b', 'shop'], [',', 'settings'],
      ['o', 'add'], ['r', 'refresh'], ['l', 'log'], ['y', 'stats'], ['s', 'capture', true],
      ['g', 'gallery', true], ['w', 'close', true], ['q', 'quit'], ['?', 'help'], ['m', 'minimize']
    ]
    for (const [key, command, shift] of cases) {
      assert.equal(bindings.command({ key, shift, ...cmd }), command, key)
      assert.equal(bindings.command({ key, shift, ...cmd, isComposing: true }), undefined)
      assert.equal(bindings.command({ key, shift }), undefined)
    }
    for (const code of ['Enter', 'NumpadEnter']) {
      assert.equal(bindings.command({ code, ...cmd }), 'home')
      assert.equal(bindings.command({ code, ...cmd, shift: true }), undefined)
    }
    assert.equal(bindings.command({ code: 'F11' }), mac ? undefined : 'full')
    assert.equal(bindings.command({ code: 'KeyF', control: true, meta: true }), mac ? 'full' : undefined)
    assert.equal(bindings.assign('fullScreen', null), undefined)
    assert.equal(bindings.command({ code: 'F11' }), undefined)
    assert.equal(bindings.command({ code: 'KeyF', control: true, meta: true }), undefined)
    assert.equal(bindings.restore('fullScreen'), undefined)
    assert.equal(bindings.hint('fullScreen'), mac ? '⌃⌘F' : 'F11')
    assert.deepEqual(bindings.overrides(), {})
  }
})

test('MENU-06 recording rejects reserved and duplicate commands without changing bindings', () => {
  const keys = new Shortcuts(true)
  assert.match(keys.assign('home', chord('k')), /already used for Controllers/)
  assert.match(keys.assign('home', chord('\r')), /always available/)
  for (const [names, modifiers] of [['orly?qmw`.acxvziu', 1], ['sgw/`z', 3], ['h', 5], ['v', 7]]) {
    for (const key of names) assert.match(keys.assign('home', chord(key, modifiers)), /reserved/)
  }
  for (const invalid of [false, [], 4, 'a', {}, undefined, chord('F11'), chord('A'), chord(' '), chord('🦜'),
    chord('\u200d'), chord('a\u0302'), chord('j', -1), chord('j', 17), chord('j', 4), chord('j', 1.2),
    chord('j', '1'), { ...chord('j'), ignored: true }]) {
    assert.match(keys.assign('home', invalid), /Hold/)
  }
  assert.deepEqual(keys.overrides(), {})
  assert.equal(keys.assign('home', chord('ø', 15)), undefined)
  assert.equal(keys.hint('home'), '⌃⌥⇧⌘Ø')
  assert.equal(label(chord('j', 7), false), 'Ctrl+Alt+Shift+J')
  assert.equal(keys.assign('home', null), undefined)
  assert.equal(keys.assign('controllers', chord('h')), undefined)
  assert.match(keys.restore('home'), /already used/)
  assert.deepEqual(keys.overrides(), { home: null, controllers: chord('h') })
  assert.equal(keys.command({ meta: true, code: 'Enter' }), 'home')
  keys.resetAll()
  assert.deepEqual(keys.overrides(), {})
})

test('MENU-06 restore changed assignments together, retain an explicit clear and inherit missing entries', () => {
  for (const values of [
    { hide: chord('h'), home: chord('h', 3), shops: null },
    { home: chord('h', 3), shops: null, hide: chord('h') }
  ]) {
    const keys = new Shortcuts(false, values)
    assert.deepEqual(keys.overrides(), values)
    assert.equal(keys.hint('settings'), 'Ctrl+,')
    assert.equal(keys.hint('shops'), 'None')
    assert.equal(keys.command({ code: 'KeyH', control: true }), 'hide')
    values.home.key = 'p'
    assert.equal(keys.hint('home'), 'Ctrl+Shift+H')
  }
  for (const values of [{ home: null, hide: chord('b') }, { home: null, unknown: null },
    { home: null, settings: chord('q') }, { home: null, hide: chord('d', 9) }, [null],
    { home: null, settings: chord('b'), shops: chord('b') }, JSON.parse('{"home":null,"__proto__":null}')]) {
    const keys = new Shortcuts(false, values)
    assert.deepEqual(keys.overrides(), {})
  }
})

test('logical characters win over physical remaps and shifted symbols use the matching base', () => {
  const mac = (code, key) => chordFor({ code, key, meta: true, shift: true }, true)
  assert.deepEqual(mac('KeyQ', 'A'), chord('a', 3))
  assert.deepEqual(mac('Slash', '?'), chord('/', 3))
  assert.deepEqual(mac('Minus', '_'), chord('-', 3))
  assert.deepEqual(mac('Digit4', '$'), chord('4', 3))
  assert.deepEqual(mac('Digit4', '¤'), chord('¤', 3))
  assert.deepEqual(mac('BracketRight', 'Ö'), chord('ö', 3))
  assert.deepEqual(chordFor({ code: 'KeyY', key: '\x19', control: true }, false), chord('y'))
  assert.equal(chordFor({ code: 'KeyH', control: true }, true), undefined)
})
