'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { grant } = require('../src/runtime/assets.cjs')
const { destination, logZoom, logKey, LogReader } = require('../src/runtime/reader.cjs')

const game = { id: 'example.log', entry: 'start.html', log: 'notes.html' }
const files = new Map(['start.html', 'notes.html', 'news/details.htm', 'sound.wav'].map(key => [key, Buffer.alloc(0)]))
const access = grant(game, files)

test('LOG-01 zoom and desktop shortcuts cover all targets', () => {
  assert.deepEqual([580, 1440, 2160, 2880, 4320, 8000].map(logZoom), [1, 1, 1.5, 2, 3, 3])
  for (const mac of [true, false]) {
    const input = { meta: mac, control: !mac, code: 'KeyL' }
    assert.equal(logKey(input, mac), 'toggle')
    assert.equal(logKey(input, !mac), undefined)
    assert.equal(logKey({ ...input, alt: true }, mac), undefined)
    assert.equal(logKey({ ...input, shift: true }, mac), undefined)
    assert.equal(logKey({ ...input, code: 'KeyX' }, mac), undefined)
  }
  for (const [code, action] of [['Enter', 'select'], ['Escape', 'back'], ['KeyX', 'details'],
    ['ArrowRight', 'right'], ['ArrowUp', 'up'], ['ArrowDown', 'down'], ['ArrowLeft', 'left']]) {
    assert.equal(logKey({ code }), action)
  }
})

test('LOG-02 only owned entry or slash links return a fragment for play', () => {
  assert.deepEqual(destination(access, access.entry + '?any#part'), { play: true, fragment: 'part' })
  assert.deepEqual(destination(access, access.origin + '#a%20b'), { play: true, fragment: 'a%20b' })
  const url = access.origin + 'news/details.htm#tips'
  assert.deepEqual(destination(access, url), { url })
  for (const input of [null, {}, 'https://example.invalid/start.html', 'javascript:void(0)', 'file:///start.html',
    'teleos://another/start.html', access.origin + 'missing.html', access.origin + 'sound.wav',
    access.origin + 'news/%2e%2e/start.html', access.entry + '#'.repeat(4096)]) {
    assert.equal(destination(access, input), null)
  }
})

test('reader binds links to a live reader document and retires only once', async () => {
  const frame = { url: access.log }
  const calls = []
  const contents = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    mainFrame: frame, getURL: () => frame.url, isDestroyed: () => false,
    debugger: Object.assign(new EventEmitter(), { attach() {}, isAttached: () => true, async sendCommand() {} }),
    loadURL: async url => { if (url !== 'about:blank') calls.push(url) },
    stop: () => calls.push('stop'), close: () => calls.push('close'), setAudioMuted: () => {},
    navigationHistory: { canGoBack: () => true, goBack: () => calls.push('history') },
    executeJavaScriptInIsolatedWorld: async () => false
  })
  const reader = new LogReader(contents, access, {
    play: fragment => { calls.push(fragment) },
    dismiss: () => { calls.push('dismiss') },
    failure: () => { calls.push('failure') }
  })
  const event = { sender: contents, senderFrame: frame }
  await reader.load()
  contents.ipc.emit('document:editing', event, true)
  assert.equal(reader.editing, true)
  contents.ipc.emit('document:editing', event, false)
  await assert.rejects(reader.load(access.entry), /Invalid reader/)
  contents.ipc.emit('reader:link', { ...event, senderFrame: { ...frame } }, access.entry)
  contents.ipc.emit('reader:link', event, access.entry, access.log)
  contents.ipc.emit('reader:link', event, access.entry + '#play')
  await reader.handle('back')
  await reader.handle('details')
  reader.close()
  contents.ipc.emit('document:editing', event, true)
  assert.equal(reader.editing, false)
  contents.ipc.emit('reader:link', event, access.entry)
  reader.close()
  assert.deepEqual(calls, [access.log, 'play', 'history', access.log, 'stop', 'close'])
})
