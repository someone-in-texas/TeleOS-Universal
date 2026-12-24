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
