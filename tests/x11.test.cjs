'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { localX11, activeX11 } = require('../src/host/linux-desktop.cjs')
const { restoreX11 } = require('../src/console/displays.cjs')

const handle = Buffer.from([2, 0, 96, 0])
const owner = '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x600002\n'
const env = { DISPLAY: ':4.0', XDG_SESSION_TYPE: 'x11', XAUTHORITY: 'auth', LD_PRELOAD: 'unrelated', PATH: 'other' }

test('HOST-04 query only a local Linux X11 display and the current window ID', async () => {
  assert.ok(localX11('linux', env))
  assert.ok(localX11('linux', { DISPLAY: 'unix:0' }))
  for (const platform of ['win32', 'darwin']) assert.equal(localX11(platform, env), false)
  const queries = []
  const available = path => path === '/usr/bin/xprop'
  const query = (...args) => { queries.push(args.slice(0, -1)); args.at(-1)(null, owner) }
  for (const other of [{ WAYLAND_DISPLAY: 'w' }, { XDG_SESSION_TYPE: 'wayland' }, { DISPLAY: '' },
    { DISPLAY: 'remote:0' }, { DISPLAY: ':0\n' }]) {
    const settings = { ...env, ...other }
    assert.equal(localX11('linux', settings), false)
    assert.equal(await activeX11(handle, { env: settings, available, query }), false)
  }
  for (const bad of [undefined, '', Buffer.alloc(4), Buffer.alloc(8), handle.subarray(1)]) {
    assert.equal(await activeX11(bad, { env, available, query }), false)
  }
  assert.equal(await activeX11(handle, { env, available: () => false, query }), false)
  assert.equal(queries.length, 0)
  assert.ok(await activeX11(handle, { env, available, query }))
  assert.deepEqual(queries, [['/usr/bin/xprop', ['-root', '_NET_ACTIVE_WINDOW'], {
    env: { DISPLAY: ':4.0', XAUTHORITY: 'auth', LC_ALL: 'C' },
    cwd: '/', timeout: 350, killSignal: 'SIGKILL', maxBuffer: 256, encoding: 'utf8'
  }]])
})

test('HOST-04 a missing tool, timeout, malformed or different reply cannot request focus', async () => {
  const available = () => true
  for (const output of [owner.replace('600002', '600003'), owner.replace('600002', '000600002'),
    owner.repeat(2), '0x600002', 'not found', '', owner + 'extra']) {
    const query = (...args) => args.at(-1)(null, output)
    assert.equal(await activeX11(handle, { env, available, query }), false)
  }
  for (const query of [() => { throw new Error('tool unavailable') }, (...args) => args.at(-1)(new Error(), owner)]) {
    assert.equal(await activeX11(handle, { env, available, query }), false)
  }
})

function fixture(reader) {
  const events = []
  const contents = name => ({ isDestroyed: () => false, focus: () => events.push(name) })
  const host = { sheetRevision: 2, menu: { phase: 'home' }, contents: contents('home'), window: {
    contentView: { setVisible: visible => events.push(visible) }, getNativeWindowHandle: () => handle,
    isVisible: () => true, isMinimized: () => false, isDestroyed: () => false, isFocused: () => false
  } }
  if (reader) host.log = { reader: { contents: contents('reader') } }
  return { host, events }
}

test('HOST-04 restore repaints the visible page and gives input only to the foreground view', async () => {
  for (const log of [false, true]) for (const owner of [false, true]) {
    const { host, events } = fixture(log)
    const check = value => { assert.equal(value, handle); return owner }
    await restoreX11(host, check, ms => assert.equal(ms, 75))
    assert.deepEqual(events, [false, true, ...(owner ? [log ? 'reader' : 'home'] : [])])
  }
})

test('HOST-04 a stale desktop answer cannot steal input after a sheet, blur, reader change or close', async () => {
  const stale = [h => { h.sheetRevision++ }, h => { h.log = null }, h => { h.log.reader = fixture(true).host.log.reader }]
  for (const change of [
    ...stale, h => { h.menu.phase = 'playing' }, h => { h.sheetOpen = true },
    h => { h.transitioning = true }, h => { h.ending = true }, h => { h.active = true },
    h => { h.window.isDestroyed = () => true }, h => { h.window.isMinimized = () => true },
    h => { h.window.isVisible = () => false }, h => { h.window.isFocused = () => true },
    h => { h.log.reader.contents.isDestroyed = () => true }
  ]) {
    for (const stage of stale.includes(change) ? ['waiting', 'query'] : ['initial', 'waiting', 'query']) {
      const { host, events } = fixture(true)
      const requests = []
      if (stage === 'initial') change(host)
      await restoreX11(host, () => {
        requests.push('query')
        if (stage === 'query') change(host)
        return true
      }, () => { if (stage === 'waiting') change(host) })
      assert.deepEqual(requests, stage === 'query' ? ['query'] : [])
      assert.ok(events.every(v => typeof v === 'boolean'))
    }
  }
})
