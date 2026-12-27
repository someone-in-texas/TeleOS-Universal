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

test('LOG-01 use the active layout for Developer Log and reload keys', () => {
  for (const mac of [true, false]) {
    const toggle = { meta: mac, control: !mac, code: 'KeyP', key: 'l' }
    assert.equal(logKey(toggle, mac), 'toggle')
    assert.equal(logKey({ ...toggle, code: 'KeyL', key: 'n' }, mac), undefined)
    assert.equal(logKey({ ...toggle, isComposing: true }, mac), undefined)
    assert.equal(logKey({ code: 'KeyB', key: 'x' }, mac), 'details')
    assert.equal(logKey({ code: 'KeyX', key: 'q' }, mac), undefined)
    assert.equal(logKey({ code: 'KeyB', key: 'x', isComposing: true }, mac), undefined)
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

function fixture() {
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
  return { calls, contents, reader, frame, event }
}

test('LOG-01 resize only when the reader scale changes and never after retirement', () => {
  const { reader, contents } = fixture()
  const changes = []
  let zoom = 1
  contents.getZoomFactor = () => zoom
  contents.setZoomFactor = value => { changes.push(value); zoom = value }
  for (const width of [800, 1440, 1441, 2160, 2161, 4320, 5000, 1440]) reader.resize(width)
  assert.deepEqual(changes, [1.5, 3, 1])
  // Navigation can reset Chromium's scale before a repeated resize.
  zoom = 2
  reader.resize(1440)
  assert.deepEqual(changes, [1.5, 3, 1, 1])
  contents.getZoomFactor = () => assert.fail('retired reader')
  reader.failed()
  reader.resize(2160)
  reader.close()
  reader.resize(2880)
})

test('LOG-01 selection goes to the current reader frame only after loading', async () => {
  const { calls, contents, reader, frame } = fixture()
  let loading = false
  contents.isLoadingMainFrame = () => loading
  frame.send = (...args) => calls.push(args)
  await reader.handle('select')
  loading = true
  await reader.handle('select')
  loading = false
  frame.detached = true
  await reader.handle('select')
  frame.detached = false
  frame.url = access.entry
  await reader.handle('select')
  frame.url = access.log
  contents.getURL = () => 'about:blank'
  await reader.handle('select')
  contents.getURL = () => frame.url
  const navigation = reader.load()
  await reader.handle('select')
  await navigation
  await reader.handle('select')
  reader.close()
  await reader.handle('select')
  assert.deepEqual(calls, [['reader:select'], access.log, ['reader:select'], 'stop', 'close'])
})

test('reader binds links to a live reader document and retires only once', async () => {
  const { calls, contents, reader, frame, event } = fixture()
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

test('a newer log link supersedes a delayed guard before it can start navigation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, reader } = fixture()
  const guard = Promise.withResolvers()
  reader.choosers.ensure = () => guard.promise
  let settled = false
  const initial = reader.load().then(() => { settled = true })
  const url = access.origin + 'news/details.htm#tips'
  const latest = reader.follow(url)
  await new Promise(setImmediate)
  assert.equal(settled, true)
  assert.deepEqual(calls, [])
  guard.resolve()
  await Promise.all([initial, latest])
  assert.deepEqual(calls, [url])
})

test('superseding and closing log pages settle both waits and silence late failures', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, reader, contents } = fixture()
  const pages = []
  reader.choosers.ensure = async () => {}
  contents.loadURL = () => {
    const page = Promise.withResolvers()
    pages.push(page)
    return page.promise
  }
  const settled = []
  const initial = reader.load().then(() => settled.push('initial'))
  await new Promise(setImmediate)
  const latest = reader.handle('details').then(() => settled.push('latest'))
  await new Promise(setImmediate)
  assert.equal(pages.length, 2)
  assert.deepEqual(settled, ['initial'])
  pages[0].reject(new Error('Old page failed'))
  await new Promise(setImmediate)
  assert.deepEqual(calls, [])
  reader.close()
  await new Promise(setImmediate)
  assert.deepEqual(settled, ['initial', 'latest'])
  pages[1].reject(new Error('Closed page failed'))
  t.mock.timers.tick(31000)
  await Promise.all([initial, latest])
  assert.deepEqual(calls, ['stop', 'close'])
})

test('a stalled log reports the active timeout once and ignores late success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, reader, contents } = fixture()
  const blocked = Promise.withResolvers()
  reader.choosers.ensure = async () => {}
  contents.loadURL = () => blocked.promise
  const active = reader.load()
  await new Promise(setImmediate)
  t.mock.timers.tick(29999)
  await new Promise(setImmediate)
  assert.deepEqual(calls, [])
  t.mock.timers.tick(1)
  await active
  assert.deepEqual(calls, ['failure'])
  assert.equal(reader.failure.stage, 'navigation-timeout')
  blocked.resolve()
  contents.emit('render-process-gone')
  await reader.follow(access.entry + '#play')
  await reader.handle('home')
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['failure'])
})

test('a detached reader settles its pending guard without a stale navigation or a second failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { calls, reader, contents } = fixture()
  const guard = Promise.withResolvers()
  reader.choosers.ensure = () => guard.promise
  let settled = false
  const loading = reader.load().then(() => { settled = true })
  contents.emit('preload-error')
  assert.equal(reader.failure.stage, 'preload')
  await new Promise(setImmediate)
  assert.equal(settled, true)
  guard.resolve()
  await loading
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['failure'])
})

test('LOG-02 a late guard cannot load either reader or hide an earlier failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { reader, contents, calls } = fixture()
  const blocked = Promise.withResolvers()
  reader.choosers.ensure = () => blocked.promise
  const pending = reader.load()
  t.mock.timers.tick(4999)
  await new Promise(setImmediate)
  assert.deepEqual(calls, [])
  t.mock.timers.tick(1)
  await pending
  assert.equal(reader.failure.stage, 'guard-timeout')
  blocked.resolve()
  contents.emit('render-process-gone')
  await reader.handle('details')
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['failure'])
  assert.equal(reader.failure.stage, 'guard-timeout')
})

test('LOG-02 an aborted active guard fails closed before any log navigation', async () => {
  const { reader, calls } = fixture()
  reader.choosers.ensure = async () => { throw Object.assign(new Error('private'), { code: 'ERR_ABORTED' }) }
  await reader.load()
  await reader.handle('details')
  assert.deepEqual(calls, ['failure'])
  assert.equal(reader.failure.stage, 'guard')
})

test('LOG-02 reports the first failed reader stage without forwarding paths or page errors', async () => {
  for (const stage of ['renderer', 'guard', 'navigation', 'detached', 'interaction']) {
    const { reader, contents, calls } = fixture()
    if (stage === 'renderer') contents.emit('render-process-gone')
    if (stage === 'guard') contents.debugger.attach = () => { throw Error('private path') }
    if (stage === 'navigation') {
      contents.loadURL = async url => { if (url !== 'about:blank') throw Error('private document') }
    }
    if (stage === 'interaction') reader.failed(new Error('private title'))
    await reader.load()
    if (stage === 'detached') contents.debugger.emit('detach')
    contents.emit('preload-error')
    assert.equal(reader.failure.stage, stage)
    assert.equal(reader.failure.message, 'The developer log could not load')
    assert.equal(calls.filter(item => item === 'failure').length, 1)
  }
})
