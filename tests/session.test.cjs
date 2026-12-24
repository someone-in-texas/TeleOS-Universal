'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { GameSession, storeID, options, deadline } = require('../src/runtime/session.cjs')
const { grant } = require('../src/runtime/assets.cjs')
const { Motor, menuEffect } = require('../src/input/motor.cjs')

function fixture(max = 3) {
  const metadata = { id: 'example.bench', maxPlayers: max, managed: true, entry: 'index.html' }
  const access = grant(metadata, new Map([['index.html', Buffer.alloc(0)]]))
  const calls = []
  const frame = { url: access.entry }
  const contents = Object.assign(new EventEmitter(), {
    ipc: Object.assign(new EventEmitter(), { handle(name, callback) { this[name] = callback } }),
    mainFrame: frame,
    isDestroyed: () => false,
    getURL: () => access.entry,
    debugger: Object.assign(new EventEmitter(), { attach() {}, isAttached: () => true, async sendCommand() {} }),
    navigationHistory: { clear() {} },
    loadURL: async url => { if (url !== 'about:blank') calls.push(url) },
    setAudioMuted: value => calls.push(value),
    stop: () => calls.push('stop'),
    close: () => calls.push('destroy'),
    executeJavaScript: async code => {
      calls.push(code)
      if (code === 'window.TeleOS?.id') return metadata.id
    }
  })
  const game = new GameSession(contents, { metadata, access }, {
    players: count => calls.push(count),
    home: controllers => calls.push(controllers ? 'controllers' : 'home'),
    failure: error => calls.push(error.message),
    closeTimeout: () => calls.push('unresponsive')
  })
  const event = { sender: contents, senderFrame: frame }
  const send = (...args) => contents.ipc.emit('game:request', event, ...args)
  return { game, metadata, access, contents, calls, event, send }
}

test('WEB-06 never load a game without native interception and retire on losing it', async () => {
  const failed = fixture()
  failed.contents.debugger.sendCommand = async command => {
    if (command === 'Page.setInterceptFileChooserDialog') throw new Error('Interception unavailable')
  }
  await assert.rejects(failed.game.load(), /Interception unavailable/)
  assert.ok(!failed.calls.includes(failed.access.entry))
  const active = fixture()
  await active.game.load()
  active.contents.debugger.emit('detach')
  assert.equal(active.game.ready, false)
  assert.equal(active.calls.at(-1), 'destroy')
  assert.match(active.game.failure.message, /disconnected/)
})

test('game identity and options have no host paths or hidden operations', () => {
  const { metadata } = fixture()
  const data = options({ ...metadata, root: 'secret', token: 'secret', assets: {} }, true)
  assert.equal(data.immersive, true)
  assert.deepEqual(data.frames, Array(4).fill(null))
  assert.doesNotMatch(JSON.stringify(data), /secret|assets|token|root/)
  assert.equal(storeID('example.bench'), '7e1696f1-8fd8-8100-8314-0e444c49e27d')
  assert.notEqual(storeID('example.bench'), storeID('example.other'))
})

test('game messages bind an exact live main frame, page and allowed argument', () => {
  const { game, event, send, calls, contents } = fixture()
  for (const change of [{ sender: {} }, { senderFrame: null }, { senderFrame: { ...contents.mainFrame } }]) {
    game.receive({ ...event, ...change }, ['home'])
  }
  contents.mainFrame.detached = true
  send('home')
  contents.mainFrame.detached = false
  contents.mainFrame.url += '#changed'
  send('home')
  contents.mainFrame.url = 'about:blank'
  contents.getURL = () => 'about:blank'
  send('home')
  contents.mainFrame.url = game.access.entry
  contents.getURL = () => game.access.entry
  for (const message of [null, {}, 'open', 'players:0', 'players:4', 'players:2.5', 'players:01',
    'players:-1', 'players:2\n', 'players:2x', 'players:3', 'home '.repeat(1024)]) send(message)
  send('home', 1)
  assert.deepEqual(calls, [])
  send('home')
  send('controllers')
  send('players:2')
  send('players:2')
  assert.equal(game.playerCount, 2)
  contents.emit('did-navigate')
  assert.equal(game.playerCount, 3)
  contents.isDestroyed = () => true
  send('home')
  assert.deepEqual(calls, ['home', 'controllers', 2, 3])
})

test('MENU-07 only a live document may set one boolean editing flag', async () => {
  const { game, event, contents } = fixture()
  const send = (...args) => contents.ipc.emit('document:editing', event, ...args)
  for (const value of [1, null, 'true', { editing: true }, [true]]) send(value)
  send(true, false)
  contents.ipc.emit('document:editing', { ...event, senderFrame: { ...event.senderFrame } }, true)
  assert.equal(game.editing, false)
  send(true)
  contents.emit('did-start-navigation', { isMainFrame: false })
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  assert.equal(game.editing, true)
  contents.emit('did-start-navigation', { isMainFrame: true })
  assert.equal(game.editing, false)
  await game.close()
  send(true)
  assert.equal(game.editing, false)
})

test('only the startup hash can change and a wrong or missing API fails closed', async () => {
  const { game, contents, calls } = fixture()
  await game.load('https://example.invalid/')
  assert.equal(calls[0], game.access.entry + '#https://example.invalid/')
  contents.executeJavaScript = async () => 'example.other'
  await assert.rejects(game.load(), /Missing game API/)
  assert.ok(calls.includes('stop'))
  assert.equal(game.ready, false)
  await assert.rejects(deadline(new Promise(() => {}), 5, 'deadline'), /deadline/)
})

test('CART-07 the startup deadline stops a late guard from navigating to the game', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { game, contents, calls } = fixture()
  const delayed = Promise.withResolvers()
  contents.debugger.sendCommand = () => delayed.promise
  const loading = game.load()
  t.mock.timers.tick(29999)
  await new Promise(setImmediate)
  assert.deepEqual(calls, [])
  t.mock.timers.tick(1)
  await assert.rejects(loading, /Game loading timed out/)
  assert.deepEqual(calls, ['stop', 'Game loading timed out'])
  delayed.resolve()
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['stop', 'Game loading timed out'])
  assert.equal(game.ready, false)
})

test('CART-07 a pending launch settles when closed or failed even before navigation replies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const action of ['close', 'fail']) {
    const { game, contents, calls, send } = fixture()
    const navigation = Promise.withResolvers()
    const begun = Promise.withResolvers()
    contents.loadURL = async url => {
      if (url === 'about:blank') return
      begun.resolve()
      await navigation.promise
    }
    const outcome = []
    const loading = game.load().then(() => outcome.push('closed'), error => outcome.push(error.message))
    await begun.promise
    if (action === 'close') await game.close()
    else send('script-error')
    await new Promise(setImmediate)
    assert.deepEqual(outcome, [action === 'close' ? 'closed' : 'A cartridge startup script failed'])
    const before = calls.slice()
    navigation.resolve()
    t.mock.timers.tick(31000)
    await loading
    await new Promise(setImmediate)
    assert.deepEqual(calls, before)
    assert.equal(game.ready, false)
  }
})

test('a script, preload or renderer failure ends the session once', () => {
  for (const [event, pattern] of [['script-error', /startup/], ['preload-error', /preload/],
    ['render-process-gone', /exited/]]) {
    const { game, contents, calls, send } = fixture()
    if (event === 'script-error') send(event)
    else contents.emit(event)
    send('home')
    contents.emit('did-finish-load')
    contents.emit('render-process-gone')
    assert.equal(game.ready, false)
    assert.equal(calls.length, 1)
    assert.match(calls[0], pattern)
  }
})

test('single suspension, restore, close and rejection after retirement', async () => {
  const { game, contents, calls, send } = fixture()
  contents.emit('did-finish-load')
  await game.displayMode(true)
  await game.suspend()
  await game.suspend()
  send('home')
  send('controllers')
  await game.resume()
  await game.resume()
  const closed = game.close()
  assert.equal(closed, game.close())
  send('players:1')
  await game.suspend()
  await closed
  assert.deepEqual(calls, ['window.__teleos?.displayMode(false)', 'window.__teleos?.displayMode(true)',
    true, 'window.__teleos?.suspend()', false, 'window.__teleos?.resume([null,null,null,null])',
    'window.__teleos?.close()', 'stop', 'destroy'])
})

test('an unresponsive renderer cannot hold the window open indefinitely', async () => {
  const { game, contents, calls } = fixture()
  contents.executeJavaScript = () => new Promise(() => {})
  await game.close()
  await game.close()
  assert.deepEqual(calls, ['unresponsive', 'stop', 'destroy'])
})

test('PAD-18 output requires the current delivered handle in a ready owned main frame', async () => {
  const { game, event, send, contents } = fixture()
  const motor = new Motor(async () => true)
  const device = { id: 'Controller', buttons: Array(16).fill(0), axes: [0, 0, 0, 0], rumble: motor.device }
  const request = { index: 1, id: motor.device.id, effect: menuEffect('tick') }
  const body = JSON.stringify(request)
  const play = contents.ipc['game:rumble']
  const attempts = []
  const stops = []
  game.callbacks.rumble = async value => { attempts.push(value); return true }
  game.callbacks.stopRumble = from => stops.push(from)
  await game.input([null, device, null, null])
  assert.equal(await play(event, body), 'preempted')
  contents.emit('did-finish-load')
  assert.equal(await play({ ...event, senderFrame: {} }, body), 'preempted')
  assert.equal(await play(event, body, body), 'preempted')
  assert.equal(await play(event, request), 'preempted')
  assert.equal(await play(event, body.replace(motor.device.id, new Motor().device.id)), 'preempted')
  assert.equal(await play(event, body + 'x'), 'preempted')
  assert.equal(await play(event, body), 'complete')
  send('players:1')
  assert.equal(await play(event, body), 'preempted')
  send('players:2')
  await game.suspend()
  assert.equal(await play(event, body), 'preempted')
  await game.resume()
  assert.equal(await play(event, body), 'complete')
  contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  assert.equal(await play(event, body), 'complete')
  contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  assert.equal(await play(event, body), 'preempted')
  await game.close()
  assert.equal(await play(event, body), 'preempted')
  assert.deepEqual(stops, [1, 2, undefined, undefined, undefined])
  assert.deepEqual(attempts, [request, request, request])
})

test('WEB-01 the owned main frame can read its starting state once per committed document', async () => {
  const { game, contents, event } = fixture()
  function initial(sender, ...args) {
    const packet = { ...event, ...sender }
    contents.ipc.emit('game:initial', packet, ...args)
    return packet.returnValue
  }
  await game.displayMode(true)
  const held = { id: 'One', buttons: Array(16).fill(1), axes: [1, 0, 0, 0], serial: 'hidden' }
  await game.input([held, null, null, held])
  assert.equal(initial(), null)
  contents.emit('did-navigate')
  for (const change of [{ sender: {} }, { senderFrame: null }, { senderFrame: { ...contents.mainFrame } }]) {
    assert.equal(initial(change), null)
  }
  assert.equal(initial({}, false), null)
  contents.mainFrame.detached = true
  assert.equal(initial(), null)
  contents.mainFrame.detached = false
  contents.mainFrame.url += '#changed'
  assert.equal(initial(), null)
  contents.mainFrame.url = game.access.entry
  const { config, suspended } = initial()
  assert.equal(suspended, false)
  assert.equal(config.immersive, true)
  assert.equal(config.frames[0].buttons[0], 0)
  assert.equal(config.frames[0].axes[0], 0)
  assert.equal(config.frames[3], null)
  assert.doesNotMatch(JSON.stringify(config), /hidden|serial/)
  assert.equal(initial(), null)
  contents.emit('did-start-navigation', { isMainFrame: true })
  assert.equal(initial(), null)
  await game.suspend()
  await game.displayMode(false)
  contents.emit('did-navigate')
  assert.deepEqual(initial(), { config: { ...config, immersive: false }, suspended: true })
  contents.emit('did-navigate')
  contents.emit('did-finish-load')
  assert.equal(initial(), null)
  contents.emit('did-navigate')
  await game.close()
  assert.equal(initial(), null)
})

test('WEB-01 a failed or superseded view returns no document options', () => {
  for (const action of ['failed', 'closed', 'moved', 'superseded']) {
    const { game, contents, event } = fixture()
    contents.emit('did-navigate')
    if (action === 'failed') game.failed(new Error('Stopped'))
    if (action === 'closed') contents.isDestroyed = () => true
    if (action === 'moved') {
      contents.mainFrame.url = 'about:blank'
      contents.getURL = () => contents.mainFrame.url
    }
    if (action === 'superseded') contents.emit('did-start-navigation', { isMainFrame: true })
    contents.ipc.emit('game:initial', event)
    assert.equal(event.returnValue, null)
  }
})

test('WEB-05 smoke shutdown waits for the renderer after the game replies', async () => {
  const { retire } = require('../src/checks/renderer.cjs')
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  let finished = false
  const waiting = retire(contents, async () => {}).then(() => { finished = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(finished, false)
  contents.emit('destroyed')
  await waiting
  assert.equal(finished, true)
  assert.equal(contents.listenerCount('destroyed'), 0)
})

test('WEB-05 handle synchronous destruction, failed cleanup and retired test views', async () => {
  const { retire } = require('../src/checks/renderer.cjs')
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false })
  await retire(contents, () => contents.emit('destroyed'))
  await assert.rejects(retire(contents, () => { throw new Error('Expected failure') }), /Expected failure/)
  assert.equal(contents.listenerCount('destroyed'), 0)
  contents.isDestroyed = () => true
  await retire(contents, () => assert.fail('Already closed'))
})
