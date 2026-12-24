'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { templates, controlsAvailable, enabled, recent, refreshLabel } = require('../src/console/commands.cjs')

function fixture(target = 'linux-arm64') {
  const game = { id: 'example.sky', title: 'Night & Day', hasLog: true }
  const storage = { values: { edition: 'universal' }, write() {} }
  const menu = new ConsoleMenu({ game, media: new Map() }, storage, target)
  return { ready: true, active: true, menu, capture: { permitted: () => true } }
}
const byID = (host, key) => templates(host).main.flatMap(item => item.submenu).find(item => item.id === key)

test('MENU-03 main menus, editing roles, launch location and current shortcut hints on all hosts', () => {
  for (const target of ['windows-x64', 'linux-arm64', 'macos-x64']) {
    const host = fixture(target)
    const { menu } = host
    const { main, launch } = templates(host)
    assert.equal(main.some(item => item.label === 'Launch'), !menu.mac)
    assert.equal(launch.at(-1).label, menu.mac ? 'Night & Day' : 'Night && Day')
    assert.equal(launch.some(item => item.id === 'resume'), false)
    assert.deepEqual(main.find(item => item.label === 'Edit').submenu.flatMap(item => item.role || []),
      ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'])
    for (const item of ['add', 'about', 'quit', 'hide', 'minimize', 'controllers', 'full', 'shop', 'settings',
      'help', 'refresh', 'home', 'capture', 'gallery', 'stats', 'log', 'closeWindow']) {
      assert.equal(byID(host, item).enabled, true, item)
    }
    assert.equal(byID(host, 'close').enabled, false)
    assert.ok(byID(host, 'controllers').label.endsWith(menu.mac ? '⌘K' : 'Ctrl+K'))
    menu.shortcuts.assign('controllers', null)
    assert.equal(byID(host, 'controllers').label, 'Controllers')
    menu.shortcuts.assign('controllers', { key: 'j', modifiers: 3 })
    assert.ok(byID(host, 'controllers').label.endsWith(menu.mac ? '⇧⌘J' : 'Ctrl+Shift+J'))
    host.live = { game: { closing: false } }
    menu.suspended = true
    assert.equal(byID(host, 'close').enabled, true)
    assert.equal(templates(host).launch[1].id, 'resume')
    host.live.game.closing = true
    assert.equal(enabled(host, 'close'), false)
  }
})

test('MENU-03 recent launcher takes six by play time, excluding retired entries', () => {
  const { menu } = fixture()
  menu.home.games = Array.from({ length: 10 }, (_, i) => ({ id: 'test.' + i, title: String(i) }))
  for (const [index, lastPlayed] of [31, 9, 21, 8, 5, 20, 28, 15, 40, 32].entries()) {
    menu.history.records['test.' + index] = { lastPlayed, days: {} }
  }
  menu.history.records['older.id'] = { lastPlayed: 50, days: {} }
  assert.deepEqual(recent(menu).map(item => item.title), ['8', '9', '0', '6', '2', '5'])
})

test('MENU-03 commands respect context, display, capture grace, modal and recording guards', () => {
  const host = fixture()
  const { menu } = host
  assert.equal(refreshLabel(host), 'Refresh Library')
  menu.layers.push({ key: 'gallery' })
  assert.equal(refreshLabel(host), 'Refresh Gallery')
  menu.layers.push({ key: 'shop' })
  assert.equal(refreshLabel(host), 'Check Included Catalogs')
  host.log = {}
  assert.equal(refreshLabel(host), 'Reload Developer Log')
  assert.equal(enabled(host, 'edit'), true)
  host.log = null
  host.capture.permitted = () => undefined
  assert.equal(enabled(host, 'capture'), false)
  menu.full = true
  assert.equal(enabled(host, 'about'), false)
  assert.equal(enabled(host, 'add'), false)
  assert.equal(enabled(host, 'full'), true)
  for (const value of [{ ready: false }, { ending: true }, { transitioning: true }]) {
    assert.equal(controlsAvailable({ ...host, ...value }), false)
    assert.equal(enabled({ ...host, ...value }, 'log'), false)
  }
  host.active = false
  assert.equal(enabled(host, 'log'), false)
  assert.equal(controlsAvailable(host), true)
  host.active = true
  menu.layers.push({ key: 'quit' })
  assert.equal(enabled(host, 'controllers'), false)
  menu.layers.push({ key: 'keys', recording: 'controllers' })
  assert.equal(enabled(host, 'quit'), false)
  assert.equal(controlsAvailable(host), false)
  menu.shelf()
  menu.phase = 'loading'
  assert.equal(enabled(host, 'home'), true)
  assert.equal(enabled(host, 'refresh'), false)
  assert.equal(enabled(host, 'wrong'), false)
})
