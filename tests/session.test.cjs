'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { GameSession, storeID, options, deadline } = require('../src/runtime/session.cjs')
const { grant } = require('../src/runtime/assets.cjs')

function fixture(max = 3) {
  const metadata = { id: 'example.bench', maxPlayers: max, managed: true, entry: 'index.html' }
  const access = grant(metadata, new Map([['index.html', Buffer.alloc(0)]]))
  const calls = []
  const frame = { url: access.entry }
  const contents = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    mainFrame: frame,
    isDestroyed: () => false,
    getURL: () => access.entry,
    loadURL: async url => { calls.push(url) },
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
