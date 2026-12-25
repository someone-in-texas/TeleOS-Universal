'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { resources, action, address, painted, entry, origin, listen } = require('../src/console/protocol.cjs')
const { shortcut, routeKeys } = require('../src/console/keys.cjs')

test('Home exposes a closed resource map with a strict policy and bounded media reads', async () => {
  const music = 'Audio/NightWindow.m4a'
  const assets = resources(new Map([[music, Buffer.from('test')]]))
  const request = (url, init) => assets.serve(new Request(url, init))
  const page = request(entry)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('permissions-policy'), /battery=\(self\)/)
  assert.match(request(origin + 'notice.html').headers.get('permissions-policy'), /battery=\(\)/)
  const policy = page.headers.get('content-security-policy')
  assert.match(policy, /default-src 'none'/)
  assert.doesNotMatch(policy, /unsafe|https:|data:|blob:/)
  assert.equal(page.headers.has('access-control-allow-origin'), false)
  const html = await page.text()
  assert.match(html, /aria-modal="true"/)
  for (const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    const result = request(origin + match[1])
    assert.equal(result.status, 200)
    if (match[1].endsWith('.js')) {
      const source = await result.text()
      assert.doesNotMatch(source, /innerHTML|outerHTML|document\.write|eval\(/)
      new (require('node:vm').Script)(source)
    }
  }
  assert.equal(request(origin + music, { method: 'HEAD' }).headers.get('content-length'), '4')
  const partial = request(origin + music, { headers: { Range: 'bytes=2-3' } })
  assert.equal(partial.status, 206)
  assert.equal(await partial.text(), 'st')
  assert.equal(request(origin + music, { method: 'POST' }).status, 403)
  for (const url of [entry + '?extra', 'file:///missing', origin + 'preload.cjs', 'teleos://example.bench/',
    'https://example.invalid/', origin + 'unknown.jpg', origin + 'Audio/%2e%2e%2findex.html']) {
    assert.equal(request(url).status, 403)
  }
  for (const key of ['../index.html', 'photo.png?name', '.hidden/Mark.png', 'remote.js']) {
    assert.throws(() => resources(new Map([[key, Buffer.from('')]])))
  }
  assert.equal(assets.allow({ method: 'GET', resourceType: 'subFrame', url: entry }), false)
  assert.equal(assets.allow({ method: 'GET', resourceType: 'mainFrame', url: origin + 'home.js' }), false)
})

test('only the live main Home frame can issue pointer commands', () => {
  const frame = { url: entry }
  const contents = { isDestroyed: () => false, mainFrame: frame, getURL: () => entry }
  const event = { sender: contents, senderFrame: frame }
  for (const key of ['ready', 'hover-game', 'click-game', 'gameMenu', 'gameMenu-1', 'click-item-11', 'day-42', 'shelf-3', 'close',
    'wheelNext', 'wheelPrevious', 'rank-0', 'rank-465', 'period-2', 'padReady-1', 'padReady-2999999999',
    'padCancel-1', 'padCancel-2999999999', 'openPhotos']) {
    assert.equal(action(contents, event, [key]), key)
  }
  for (const args of [[], ['ready', true], [''], ['quit'], ['click-'], ['getMac'], ['gameMenu-0'], ['gameMenu-1000'],
    ['gameDetails'], ['gameDetails-1'], ['gameMenu-mark'], ['openPhotos', 'some/path'], ['openPhotos-1'],
    ['hide'], ['click-' + 'a'.repeat(45)], ['day-222'], ['rank--1'], ['period-3'], ['rank-1123456'],
    [{ key: 'ready' }], ['click-../'], ['padReady-0'], ['padReady-01'], ['padReady-1-2'], ['padReady-11111111111'],
    ['padCancel-0'], ['padCancel-01'], ['padCancel-1-2'], ['padCancel-11111111111']]) {
    assert.equal(action(contents, event, args), null)
  }
  assert.equal(action(contents, { ...event, sender: {} }, ['ready']), null)
  assert.equal(action(contents, { ...event, senderFrame: { ...frame } }, ['ready']), null)
  assert.equal(action(contents, { ...event, senderFrame: { ...frame } }, ['openPhotos']), null)
  frame.detached = true
  assert.equal(action(contents, event, ['ready']), null)
  frame.detached = false
  frame.url = 'teleos://example.bench/'
  assert.equal(action(contents, event, ['ready']), null)
})

test('preview URLs require a live Home preview and never expose a path', async () => {
  const previews = new Map()
  const assets = resources(new Map(), previews)
  const request = path => assets.serve(new Request(origin + path))
  assert.equal(request('preview-1.png').status, 403)
  previews.set('preview-1.png', Buffer.from('photo'))
  previews.set('private.png', Buffer.from('not a preview'))
  assert.equal(await request('preview-1.png').text(), 'photo')
  assert.equal(request('private.png').status, 403)
  assert.equal(request('preview-1.png?other').status, 403)
  assert.equal(assets.allow({ url: origin + 'preview-1.png', method: 'GET', resourceType: 'mainFrame' }), false)
  previews.clear()
  assert.equal(request('preview-1.png').status, 403)
})

test('refresh adds only reviewed image names from the Home media map', async () => {
  const media = new Map()
  const assets = resources(media)
  const request = name => assets.serve(new Request(origin + name))
  const file = 'shop/' + 'a'.repeat(64) + '.webp'
  assert.equal(request(file).status, 403)
  for (const name of [file, file + '.png', 'other.png', file + '.js']) media.set(name, Buffer.from('cover'))
  assert.equal(await request(file).text(), 'cover')
  for (const name of [file + '.png', 'other.png', file + '.js']) assert.equal(request(name).status, 403)
  assert.equal(assets.allow({ url: origin + file, method: 'GET', resourceType: 'mainFrame' }), false)
})

test('SHOP-10 music access follows the active catalog and accepts only canonical local audio keys', async () => {
  const media = new Map()
  const assets = resources(media)
  const song = 'music/' + 'a'.repeat(64)
  for (const extension of ['.mp3', '.wav', '.js', '.mp3?copy', '.m4a']) {
    const key = song + extension
    media.set(key, Buffer.from('music'))
    const request = () => assets.serve(new Request(origin + key))
    assert.equal(request().status, ['.mp3', '.wav'].includes(extension) ? 200 : 403)
    media.delete(key)
    assert.equal(request().status, 403)
  }
})

test('game input passes through outside a host chord and repeated actions stay local', () => {
  for (const code of ['ArrowLeft', 'Space', 'Escape', 'KeyI', 'Tab', 'KeyP']) {
    assert.equal(shortcut({ code }, 'game', false), undefined)
    assert.equal(typeof shortcut({ code }, 'home', true), 'string')
  }
  assert.equal(shortcut({ code: 'Enter', meta: true }, 'game', true), 'home')
  assert.equal(shortcut({ code: 'KeyH', control: true }, 'game', false), 'home')
  assert.equal(shortcut({ code: 'KeyH', control: true }, 'home', true), undefined)
  assert.equal(shortcut({ code: 'F11' }, 'game', false), 'full')
  assert.equal(shortcut({ code: 'KeyF', meta: true, control: true }, 'game', true), 'full')
  assert.equal(shortcut({ code: 'KeyL', meta: true, isComposing: true }, 'home', true), undefined)
  const contents = new EventEmitter()
  const actions = []
  routeKeys(contents, false, () => 'home', action => actions.push(action))
  let prevented = 0
  const send = (code, type, isAutoRepeat = false) => contents.emit('before-input-event',
    { preventDefault() { prevented++ } }, { code, type, isAutoRepeat })
  send('Enter', 'keyDown')
  send('Enter', 'keyDown', true)
  send('Enter', 'keyUp')
  send('Escape', 'keyUp')
  send('ArrowUp', 'keyDown', true)
  assert.deepEqual(actions, ['select', 'up'])
  assert.equal(prevented, 4)
})

test('SHOP-13 a pad summary needs the exact title, declaration and supported access', () => {
  const pad = require('../src/console/package-consent.cjs')
  const item = { packageID: 'example.test', repository: 'https://github.com/example/test',
    identity: { owner: '345', repository: '123' }, commit: '2'.repeat(40) }
  const release = { title: 'Star', version: '1.2', digest: 'a'.repeat(64), network: 'offline' }
  const card = { label: release.title, preview: {}, details: { ...release, manifest: release.digest } }
  const summary = pad.summary(item, null, card)
  assert.ok(Object.isFrozen(summary) && pad.matches(summary, release))
  assert.deepEqual(summary, pad.summary(item, { release }))
  assert.equal(pad.summary(item, null, { ...card, preview: null }), undefined)
  assert.equal(pad.summary({ ...item, access: 'site' }, { release }), undefined)
  const online = { ...release, network: 'https' }
  for (const kind of ['controller', 'system']) {
    assert.equal(pad.summary({ ...item, kind }, { release: online }), undefined)
  }
  const shown = pad.summary({ ...item, kind: 'game' }, { release: online })
  assert.ok(pad.matches(shown, online) && !pad.matches(shown, release))
  const review = pad.controllerPanel({ name: 'Example', shown, player: 1, page: null }, key => ({ key }))
  assert.match(review.text, /Internet access at launch/)
  assert.equal(review.rows[0].key, 'back')
  for (const change of [{ version: '' }, { network: 'https' }, { digest: null }, { minimum: '999.0' }]) {
    assert.equal(pad.summary(item, { release: { ...release, ...change } }), undefined)
  }
  for (const key of [...Object.keys(release), 'minimum']) {
    assert.equal(pad.matches(summary, { ...release, [key]: 'different' }), false)
  }
  const revision = { source: 'https://github.com/example/a-gallery', branch: 'main', commit: '3'.repeat(40) }
  const pages = pad.pages(item, revision, { ...summary, title: '🟢'.repeat(52) })
  assert.ok(pages.length > 1 && pages.every(lines => lines.length <= 7))
  assert.ok(pages.flat().every(line => [...line].length <= 48 && !/\p{Cs}/u.test(line)))
  for (const text of [item.commit, revision.commit, revision.source, item.repository, item.packageID]) {
    assert.ok(pages.flat().join('').includes(text))
  }
})

test('UPD-04 only a bounded URL submission from the current Home document can reach review', () => {
  const frame = { url: entry }
  const contents = { mainFrame: frame, isDestroyed: () => false, getURL: () => entry }
  const event = { sender: contents, senderFrame: frame }
  const source = 'https://github.com/example/one'
  const args = [2, ' ' + source + '.git/ ']
  assert.deepEqual(address(contents, event, args), { id: 2, source })
  for (const value of ['', source + '?access=value', source + '/tree/main', 'git@github.com:example/one',
    'https://example.org', 'https://github.com/example/ghp_fixture', 'https://example:@github.com/example/one',
    source + '\n', 'file:///test', source + '#page']) {
    assert.deepEqual(address(contents, event, [1, value]), { id: 1, source: undefined })
  }
  for (const malformed of [[], [0, source], [-1, source], [1.5, source], ['1', source], [2, {}],
    [2, 'x'.repeat(241)], [...args, 'extra']]) assert.equal(address(contents, event, malformed), undefined)
  assert.equal(address(contents, { ...event, sender: {} }, args), undefined)
  assert.equal(address(contents, { ...event, senderFrame: { ...frame } }, args), undefined)
  frame.detached = true
  assert.equal(address(contents, event, args), undefined)
  frame.detached = false
  frame.url = origin + 'notice.html'
  assert.equal(address(contents, event, args), undefined)
  assert.equal(action(contents, event, ['click-' + source]), null)
})

test('MENU-03 native editing in the repository field cannot dispatch console commands', () => {
  const menu = { layer: { key: 'repository' } }
  const keys = ['KeyI', 'KeyV', 'Delete', 'Space', 'Tab', 'Home', 'ArrowLeft', 'Enter', 'NumpadEnter', 'F11']
  for (const mac of [true, false]) {
    const host = new EventEmitter(), actions = []
    routeKeys(host, mac, () => 'home', key => actions.push(key), { menu })
    const send = input => {
      let blocked = false
      host.emit('before-input-event', { preventDefault() { blocked = true } }, { type: 'keyDown', ...input })
      return blocked
    }
    for (const code of keys) {
      assert.equal(shortcut({ code }, 'home', mac, menu), undefined)
      assert.ok(!send({ code }))
    }
    assert.ok(!send({ code: 'KeyV', control: !mac, meta: mac }))
    assert.ok(!send({ code: 'Escape', isComposing: true }))
    assert.ok(send({ code: 'Escape' }))
    assert.deepEqual(actions, ['back'])
  }
})

test('HOME-05 keyboard activation accepts one reply from the requested Home view', () => {
  const frame = { url: entry }
  const requests = [], actions = []
  const home = Object.assign(new EventEmitter(), {
    mainFrame: frame, ipc: new EventEmitter(), getURL: () => entry, isDestroyed: () => false,
    send: (...args) => requests.push(args), setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {}
  })
  const event = { sender: home, senderFrame: frame }
  const handle = listen(home, (...args) => actions.push(args))
  const reply = (...args) => home.ipc.emit('console:activate', event, ...args)
  reply(21, 'select')
  for (const value of [0, -1, 0.1, '21', null, Number.MAX_SAFE_INTEGER + 1]) handle(value)
  handle(21)
  handle(22)
  reply(21, 'select')
  for (const bad of [[22], [22, 'select', 5], [22, 'ready'], [22, 'padReady-1'], [22, 'padCancel-1'], [22, 'quit'],
    ['22', 'select'], [22, 'click-../'], [22, ''], [22, {}]]) reply(...bad)
  home.ipc.emit('console:activate', { ...event, senderFrame: { ...frame } }, 22, 'select')
  home.ipc.emit('console:activate', { ...event, sender: {} }, 22, 'select')
  frame.detached = true
  reply(22, 'select')
  frame.detached = false
  reply(22, 'click-back')
  reply(22, 'click-confirmClose')
  handle(23)
  reply(23, 'select')
  home.isDestroyed = () => true
  handle(24)
  assert.deepEqual(requests, [21, 22, 23].map(id => ['console:activate', id]))
  assert.deepEqual(actions, [['click-back', 22], ['select', 23]])
})

test('HOME-05 focus changes can only name a row in the current Home frame', () => {
  const frame = { url: entry }
  const focused = []
  const home = Object.assign(new EventEmitter(), {
    mainFrame: frame, ipc: new EventEmitter(), getURL: () => entry, isDestroyed: () => false,
    setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {}
  })
  const event = { sender: home, senderFrame: frame }
  listen(home, assert.fail, assert.fail, (...args) => focused.push(args))
  const send = (...args) => home.ipc.emit('console:focus', event, ...args)
  for (const args of [[3], [3, 'back', true], ['3', 'back'], [3, {}], [3, ''], [3, 'game/1'],
    [3, 'x'.repeat(43)], [0, 'power'], [3.1, 'back']]) send(...args)
  home.ipc.emit('console:focus', { ...event, senderFrame: { ...frame } }, 3, 'back')
  frame.detached = true
  send(3, 'play')
  frame.detached = false
  send(3, 'back')
  send(14, 'game-3')
  assert.deepEqual(focused, [[3, 'back'], [14, 'game-3']])
})

test('Home waits for only its own current paint and always removes pending receivers', async () => {
  const ipc = new EventEmitter()
  const requests = []
  const frame = { url: entry }
  const contents = { isDestroyed: () => false, mainFrame: frame, getURL: () => entry, ipc,
    send(...args) { requests.push(args) } }
  const event = { sender: contents, senderFrame: frame }
  assert.equal(await painted(contents, undefined), false)
  assert.equal(await painted({ ...contents, getURL: () => origin + 'notice.html' }, 2), false)
  assert.equal(requests.length, 0)
  const first = painted(contents, 10), second = painted(contents, 10, { hideReceipts: true })
  const [[channel, a, view, normal], [, b, , reader]] = requests
  assert.deepEqual([normal, reader], [false, true])
  assert.equal(channel, 'console:paint')
  assert.equal(view, 10)
  assert.notEqual(a, b)
  const reply = (...args) => ipc.emit('console:painted', ...args)
  reply({ ...event, senderFrame: { ...frame } }, a, true)
  reply({ ...event, sender: {} }, a, true)
  reply(event, String(a), true)
  reply(event, a, true, 1)
  reply(event, a, 1)
  assert.equal(ipc.listenerCount('console:painted'), 2)
  reply(event, b, false)
  assert.equal(await second, false)
  assert.equal(ipc.listenerCount('console:painted'), 1)
  reply(event, b, true)
  reply(event, a, true)
  assert.equal(await first, true)
  assert.equal(ipc.listenerCount('console:painted'), 0)
  const stale = painted(contents, 11, { timeout: 10 })
  frame.detached = true
  reply(event, requests.at(-1)[1], true)
  assert.equal(await stale, false)
  assert.equal(await painted({ ...contents, send() { throw new Error('closed') } }, 11), false)
  assert.equal(ipc.listenerCount('console:painted'), 0)
})

test('HOST-03 Home can report a work area only from its current main frame', () => {
  const frame = { url: entry }
  const sizes = []
  const home = Object.assign(new EventEmitter(), {
    mainFrame: frame, ipc: new EventEmitter(), getURL: () => entry, isDestroyed: () => false,
    setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy() {}
  })
  const event = { sender: home, senderFrame: frame }
  listen(home, assert.fail, null, null, (...args) => sizes.push(args))
  const send = (...args) => home.ipc.emit('console:area', event, ...args)
  for (const args of [[1000], [1000, 700, 2], ['1000', 700], [0, 600], [4.5, 800], [{}, 720],
    [1280, NaN], [Infinity, 640], [1600, -1], [1600, 65537]]) send(...args)
  home.ipc.emit('console:area', { ...event, senderFrame: { ...frame } }, 1280, 720)
  home.ipc.emit('console:area', { ...event, sender: {} }, 1280, 720)
  frame.detached = true
  send(1280, 720)
  frame.detached = false
  frame.url = 'teleos://example.bench/'
  send(1280, 720)
  frame.url = entry
  send(1280, 720)
  assert.deepEqual(sizes, [[1280, 720]])
})

test('HOST-03 the isolated Linux Home preload reports only the available dimensions', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const vm = require('node:vm')
  const code = fs.readFileSync(path.join(__dirname, '../src/console/preload.cjs'), 'utf8')
  for (const platform of ['linux', 'darwin', 'win32']) {
    const areas = []
    let menu, changed
    const screen = { availWidth: 1600, availHeight: 900, label: 'Private', addEventListener(name, listener) {
      assert.equal(name, 'change')
      changed = listener
    } }
    const context = {
      process: { platform, sandboxed: true, contextIsolated: true, isMainFrame: true },
      location: { href: entry }, screen, window: { addEventListener() {} },
      require(id) {
        assert.equal(id, 'electron')
        return { ipcRenderer: { on() {}, send(key, ...args) { if (key === 'console:area') areas.push(args) } },
          contextBridge: { exposeInMainWorld(_, api) { menu = api } } }
      }
    }
    vm.runInNewContext(code, context)
    menu.start(() => {}, () => {})
    if (platform === 'linux') {
      screen.availWidth = 1280
      screen.availHeight = 720
      changed({ isTrusted: false })
      changed({ isTrusted: true })
      assert.deepEqual(areas, [[1600, 900], [1280, 720]])
    } else {
      assert.deepEqual(areas, [])
      assert.equal(changed, undefined)
    }
  }
})

test('PHOTO-02 Home hides reader notices throughout the capture wait', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const vm = require('node:vm')
  const listeners = {}, replies = [], frames = []
  const ipcRenderer = {
    on(channel, cb) { listeners[channel] = cb },
    send(channel, ...args) { if (channel === 'console:painted') replies.push(args) }
  }
  let menu, capturing = false
  const context = {
    process: { sandboxed: true, contextIsolated: true, isMainFrame: true },
    location: { href: entry },
    window: { addEventListener() {} },
    getComputedStyle: () => ({ opacity: capturing ? '0' : '1' }),
    document: { getElementById(id) {
      assert.equal(id, 'receipts')
      return { classList: { contains(name) { return name === 'capturing' && capturing } } }
    } },
    requestAnimationFrame: fn => frames.push(fn),
    require(id) {
      assert.equal(id, 'electron')
      return { ipcRenderer, contextBridge: { exposeInMainWorld(_, api) { menu = api } } }
    }
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/console/preload.cjs'), 'utf8'), context)
  menu.start(() => {}, () => {})
  const show = view => listeners['console:view'](null, { foreground: true, phase: 'home' }, undefined, view)
  const capture = (id, hide = true) => listeners['console:paint'](null, id, 4, hide)
  const frame = () => frames.splice(0).forEach(fn => fn())
  show(4)
  capture(1, false)
  frame()
  assert.deepEqual(replies, [])
  frame()
  assert.deepEqual(replies, [[1, true]])
  capturing = true
  capture(2)
  frame()
  frame()
  assert.equal(replies.length, 1)
  capture(3)
  frame()
  frame()
  assert.deepEqual(replies, [[1, true], [2, true]])
  show(5)
  frame()
  frame()
  assert.deepEqual(replies.at(-1), [3, false])
  show(4)
  capture(4)
  frame()
  capturing = false
  frame()
  assert.deepEqual(replies.at(-1), [4, false])
  assert.equal(frames.length, 0)
})
