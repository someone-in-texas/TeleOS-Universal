'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { screenReaderEnabled } = require('../src/host/linux-desktop.cjs')

const address = 'unix:path=/run/user/1000/bus'
const env = { DBUS_SESSION_BUS_ADDRESS: address, PATH: 'other', LD_PRELOAD: 'unrelated', HOME: 'unused' }
const available = () => true
const yes = { status: 0, stdout: '(<true>,)\n' }

test('HOME-05 Linux reads only the session screen reader status before starting Chromium', () => {
  let invocation
  const query = (...args) => { invocation = args; return yes }
  const calls = []
  assert.ok(screenReaderEnabled({ env, available: file => { calls.push(file); return true }, query }))
  assert.deepEqual(calls, ['/usr/bin/gdbus'])
  assert.deepEqual(invocation, ['/usr/bin/gdbus', [
    'call', '--session', '--dest', 'org.a11y.Bus', '--object-path', '/org/a11y/bus',
    '--method', 'org.freedesktop.DBus.Properties.Get', 'org.a11y.Status', 'ScreenReaderEnabled'
  ], { env: { DBUS_SESSION_BUS_ADDRESS: address, LC_ALL: 'C' }, cwd: '/', encoding: 'utf8',
    timeout: 350, killSignal: 'SIGKILL', maxBuffer: 256, stdio: ['ignore', 'pipe', 'ignore'] }])
  for (const key of ['path', 'abstract']) {
    const bus = 'unix:' + key + '=/tmp/dbus-QVf97p,guid=' + 'a'.repeat(32)
    assert.ok(screenReaderEnabled({ env: { DBUS_SESSION_BUS_ADDRESS: bus }, available, query }))
    assert.equal(invocation[2].env.DBUS_SESSION_BUS_ADDRESS, bus)
  }
})

test('HOME-05 skip unavailable or non-local Linux session services and ignore uncertain replies', () => {
  let calls = 0
  const query = () => { calls++; return yes }
  for (const bus of [undefined, '', 'tcp:host=localhost,port=2', 'autolaunch:', 'unix:path=relative',
    'unixexec:path=/example', address + ';other', address + ',guid=bad', address + '\n', address + 'a'.repeat(512)]) {
    assert.equal(screenReaderEnabled({ env: { DBUS_SESSION_BUS_ADDRESS: bus }, available, query }), false)
  }
  assert.equal(screenReaderEnabled({ env, available: () => false, query }), false)
  assert.equal(calls, 0)
  for (const result of [{ status: null }, { ...yes, status: 1 }, { ...yes, signal: 'SIGKILL' },
    { ...yes, error: new Error('timeout') }, { status: 0, stdout: '(<false>,)\n' },
    { status: 0, stdout: 'noise\n(<true>,)\n' }, { status: 0, stdout: 'true' }]) {
    assert.equal(screenReaderEnabled({ env, available, query: () => result }), false)
  }
  assert.equal(screenReaderEnabled({ env, available, query: () => { throw new Error('gone') } }), false)
})

test('HOME-05 reserve the screen reader override for a Linux interactive console', () => {
  for (const flags of [[], ['--smoke', '--console'], ['--play'], ['--console', '--screen-reader']]) {
    const result = spawnSync(process.execPath, [require.resolve('../tools/run.cjs'), '--screen-reader', ...flags, 'no-host'],
      { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage: node tools\/run/)
  }
})

function readerWarning(t, players = []) {
  const { EventEmitter } = require('node:events')
  const { Power } = require('../src/console/power.cjs')
  const { showDocuments } = require('../src/console/window.cjs')
  const host = workspace()
  const home = [], inline = [], messages = []
  const parent = host.window
  parent.contentView = Object.assign(new EventEmitter(), parent.contentView)
  parent.getContentBounds = () => ({ x: 0, y: 0, width: 1440, height: 810 })
  host.window = Object.assign(new EventEmitter(), parent)
  host.active = true
  host.controllers = { hub: { players } }
  host.contents = {
    isDestroyed: () => false, getURL: () => 'teleos-lab://home/index.html',
    send(name, kind, info) {
      assert.equal(name, 'notice:home')
      assert.equal(kind, 'power')
      home.push(info?.text)
      if (info) messages.push(info)
    }
  }
  const power = new Power(host)
  t.after(() => power.close())
  const { notice } = power
  notice.ready = Promise.resolve()
  notice.surface = {
    webContents: {
      isDestroyed: () => false, getURL: () => 'teleos-lab://home/notice.html',
      isOffscreen: () => false, close() {},
      send(name, info) {
        assert.equal(name, 'notice:view')
        inline.push(info?.text)
        if (info) messages.push(info)
      }
    },
    getBounds: () => ({}), setBounds() {}, setVisible(value) { this.visible = value }
  }
  if (!players.length) power.host = { kind: 'battery', percent: 12 }
  function display(phase) {
    host.menu.phase = phase === 'log' ? 'home' : phase
    host.log = phase === 'log' ? {} : null
    power.update()
    showDocuments(host)
  }
  return { power, host, home, inline, messages, display, children: parent.contentView.children }
}

test('HOST-07 follow the active document without restarting a warning in reader mode', async t => {
  const { setImmediate: turn } = require('node:timers/promises')
  const { power, host, home, inline, display, children } = readerWarning(t)
  const text = 'Battery low · 12%'
  const { surface } = power.notice
  display('home')
  await turn()
  const until = power.warnings.current.until
  assert.ok(Number.isFinite(until))
  display('loading')
  await turn()
  assert.deepEqual(home, [text])
  assert.ok(children.includes(host.screen) && !children.includes(surface))
  for (const where of ['playing', 'log']) {
    display(where)
    display(where)
    await turn()
    assert.ok(!children.includes(host.screen) && children.at(-1) === surface)
    assert.equal(surface.visible, true)
    assert.equal(inline.at(-1), text)
    assert.equal(home.at(-1), undefined)
    display('home')
    await turn()
    assert.ok(children.includes(host.screen) && !children.includes(surface))
    assert.equal(surface.visible, false)
    assert.equal(home.at(-1), text)
    assert.equal(power.warnings.current.until, until)
  }
  assert.deepEqual(inline, [text, undefined, text, undefined])
  assert.deepEqual(home, [text, undefined, text, undefined, text])
})

test('HOST-08 a pending controller alert follows a quick return Home only once', async t => {
  const { setImmediate: turn } = require('node:timers/promises')
  const player = { token: 1, power: { status: 1, percent: 8 } }
  const { power, home, inline, display, children } = readerWarning(t, [null, player])
  const ready = Promise.withResolvers()
  t.after(() => ready.resolve())
  power.notice.ready = ready.promise
  display('playing')
  display('home')
  await turn()
  assert.deepEqual(home, ['Player 2  ·  Battery critical'])
  assert.ok(power.warnings.warned.has(1))
  display('log')
  player.power.status = 3
  display('log')
  ready.resolve()
  await turn()
  assert.equal(power.warnings.current, null)
  assert.ok(!children.includes(power.notice.surface))
  assert.deepEqual(home, ['Player 2  ·  Battery critical', undefined])
  assert.deepEqual(inline.filter(Boolean), [])
})

test('HOST-07 announce one sentence for a new warning without repeating it on another view', async t => {
  const { setImmediate: turn } = require('node:timers/promises')
  const { power, display, messages } = readerWarning(t)
  for (const page of ['home', 'playing', 'home', 'log', 'home']) {
    display(page)
    await turn()
  }
  assert.deepEqual(messages.map(m => m.announce), [true, false, false, false, false])
  power.host = { kind: 'external', charging: true, percent: 12 }
  display('home')
  power.host = { kind: 'battery', percent: 11 }
  display('playing')
  await turn()
  assert.equal(messages.length, 6)
  assert.equal(messages[5].announce, true)
  assert.match(messages[5].text, /11%/)
})

test('HOST-07, HOST-08 and save imports join both lines for speech and fall back to the live status', () => {
  const vm = require('node:vm')
  const source = require('node:fs').readFileSync(require.resolve('../src/console/notice-preload.cjs'), 'utf8')
  const document = {}
  const announce = vm.runInNewContext(source + '\nannounceHint', {
    process: {}, location: { href: 'teleos-lab://home/index.html' }, document,
    require(name) { assert.equal(name, 'electron'); return {} }
  })
  const { batteryHint, saveHint } = require('../src/console/notice.cjs')
  const host = { kind: 'power', announce: true, ...batteryHint({ kind: 'host', percent: 12 }, false) }
  const pad = { kind: 'power', announce: true, ...batteryHint({ kind: 'pad', index: 1 }, false) }
  const imported = { ...saveHint(3), announce: true }
  assert.equal(announce(host), false)
  assert.equal(announce(imported), false)
  document.ariaNotify = () => { throw new Error('Off') }
  assert.equal(announce(host), false)
  const speech = []
  document.ariaNotify = message => speech.push(message)
  assert.equal(announce({ ...host, kind: 'capture' }), false)
  assert.equal(announce({ ...host, announce: undefined }), false)
  assert.ok(announce(host))
  assert.ok(announce({ ...host, announce: false }))
  assert.ok(announce(pad))
  assert.ok(announce(imported))
  assert.deepEqual(speech, [
    'Battery low, 12%. Connect your computer to power.',
    'Player 2, Battery critical. Plug in this controller to charge it.',
    '3 saves imported. Originals kept.'
  ])
})

function workspace() {
  const children = []
  const contentView = {
    children,
    addChildView(view, index = children.length) {
      assert.ok(!children.includes(view))
      children.splice(index, 0, view)
    },
    removeChildView(view) {
      assert.ok(children.includes(view))
      children.splice(children.indexOf(view), 1)
    }
  }
  const make = () => ({ setVisible(value) { this.visible = value } })
  const screen = make()
  const live = { game: {}, view: make() }
  const bar = make()
  children.push(live.view, screen, bar)
  return { screenReader: true, window: { contentView, isDestroyed: () => false },
    screen, live, bar, menu: { phase: 'loading' } }
}

test('HOME-05 retain the initial game viewport and expose only the active document in reader mode', () => {
  const { showDocuments, showView } = require('../src/console/window.cjs')
  const host = workspace()
  const { screen, live, bar, menu, window: { contentView: { children } } } = host
  showView(host, bar, false)
  showDocuments(host)
  assert.deepEqual(children, [live.view, screen])
  assert.equal(live.view.visible, false)
  assert.equal(screen.visible, true)
  menu.phase = 'playing'
  showDocuments(host)
  showView(host, bar, true)
  showDocuments(host)
  assert.deepEqual(children, [live.view, bar])
  assert.equal(screen.visible, false)
  assert.equal(live.view.visible, true)
  menu.phase = 'home'
  showDocuments(host)
  assert.deepEqual(children, [screen, bar])
  showView(host, bar, false)
  showView(host, bar, false)
  host.log = {}
  showDocuments(host)
  assert.deepEqual(children, [])
  host.log = null
  showDocuments(host)
  assert.deepEqual(children, [screen])
  menu.phase = 'playing'
  showDocuments(host)
  assert.deepEqual(children, [live.view])
  assert.equal(live.view.visible, true)
})

test('HOME-05 other sessions keep the original attached views through log and game transitions', () => {
  const { showDocuments, showView } = require('../src/console/window.cjs')
  const host = workspace()
  host.screenReader = false
  const { screen, live, bar, menu, window: { contentView: { children } } } = host
  showView(host, bar, false)
  for (const phase of ['loading', 'playing', 'home']) {
    menu.phase = phase
    host.log = phase === 'home' ? {} : null
    showDocuments(host)
    assert.deepEqual(children, [live.view, screen, bar])
    assert.equal(live.view.visible, phase === 'playing')
    assert.equal(screen.visible, phase !== 'playing')
  }
})

test('HOME-05 a transient notice leaves the tree when hidden and can return above the same game', () => {
  const { showView, showDocuments, detachView } = require('../src/console/window.cjs')
  const host = workspace()
  const { window, live, bar, menu } = host
  const notice = { visible: true, setVisible(value) { this.visible = value } }
  const root = window.contentView
  root.addChildView(notice)
  menu.phase = 'playing'
  showDocuments(host)
  assert.deepEqual(root.children, [live.view, bar, notice])
  showView(host, notice, false)
  assert.equal(notice.visible, false)
  assert.deepEqual(root.children, [live.view, bar])
  showView(host, notice, true)
  assert.deepEqual(root.children, [live.view, bar, notice])
  showView(host, notice, false)
  detachView(window, notice)
  assert.deepEqual(root.children, [live.view, bar])
})
