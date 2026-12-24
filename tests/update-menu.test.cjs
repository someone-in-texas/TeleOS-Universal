'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { UpdateManager } = require('../src/console/update-manager.cjs')
const { enabled } = require('../src/console/commands.cjs')
const { libraryFixture, source } = require('./update-fixture.cjs')

function setup(t) {
  const fixture = libraryFixture(t)
  const { storage, home, library } = fixture
  home.shops = []
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const copies = [], calls = []
  const host = { menu, library, ready: true, active: true, toast() {}, fail: assert.fail,
    window: { isDestroyed: () => false, isMinimized: () => false } }
  const manager = new UpdateManager(host, input => calls.push(input), url => copies.push(url))
  host.present = () => manager.sync()
  function press(key, pad = false) {
    const effect = menu.action(key, pad)
    if (effect?.type === 'update') manager.action(effect.key)
    manager.sync()
  }
  press('settings')
  press('click-updates')
  return { ...fixture, host, menu, manager, copies, calls, press }
}

test('UPD-02 default to Cancel and discard review on focus, window, pad and library changes', t => {
  const { host, menu, manager, calls, press, library } = setup(t)
  const actions = new Set()
  for (const change of ['blur', 'display', 'pad', 'library', 'cancel']) {
    press('click-updCheck')
    const { action, focus } = menu.layer
    assert.equal(menu.layer.key, 'updateReview')
    assert.equal(focus, 'back')
    assert.ok(!actions.has(action))
    assert.equal(enabled(host, 'settings'), false)
    for (const stale of actions) press('click-' + stale)
    assert.equal(menu.layer.focus, 'back')
    actions.add(action)
    if (change === 'blur') host.active = false
    if (change === 'display') menu.displayMode(false, true)
    if (change === 'pad') press('down', true)
    if (change === 'library') library.refresh()
    if (change === 'cancel') press('select')
    manager.sync()
    host.active = true
    menu.displayMode(false, false)
    assert.equal(menu.layer.key, 'updates')
    press('click-' + action)
    assert.deepEqual(calls, [])
  }
})

test('UPD-03 controllers can read status and mute reminders, with no route to the clipboard or network', t => {
  const { press, copies, calls, menu, gameFile } = setup(t)
  press('click-updCheck', true)
  assert.equal(menu.layer.key, 'updates')
  press('click-updItem-0', true)
  assert.equal(menu.layer.key, 'updateItem')
  assert.ok(menu.view().panel.controls.includes(source))
  press('click-updMute', true)
  assert.equal(menu.software.detail(menu.layer.item).muted, true)
  press('click-updCopy', true)
  assert.equal(copies.length, 0)
  press('click-updCopy')
  assert.deepEqual(copies, [source])
  fs.appendFileSync(gameFile, '\n')
  press('click-updCopy')
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(copies, [source])
  assert.deepEqual(calls, [])
})

test('UPD-02 show no-source help and manage a checkout locally without disclosing its location', t => {
  const { press, host, library, folder, menu, base, calls } = setup(t)
  fs.mkdirSync(folder + '/.git')
  menu.home.profiles = []
  library.refresh()
  host.present()
  const panel = menu.view().panel
  assert.ok(panel.rows.find(row => row.key === 'updCheck').disabled)
  assert.ok(panel.rows.find(row => row.key === 'updLogin').disabled)
  press('click-updHelp')
  assert.match(menu.view().panel.text, /Bundled packages/)
  press('back')
  press('click-updIssues')
  assert.match(menu.view().panel.text, /Manage this checkout locally/)
  assert.ok(!JSON.stringify(menu.view()).includes(base))
  assert.deepEqual(calls, [])
})

test('UPD-01 recovery requires an idle desktop, the channel helper and a verified record', t => {
  const { host, menu, library, storage, manager, press, calls } = setup(t)
  host.capture = { pending: new Set() }
  host.photos = { writes: new Set() }
  host.gallery = {}
  host.profiles = { available: () => true, refresh() {} }
  host.gamesManager = {}
  const row = () => menu.view().panel.rows.find(r => r.key === 'updRecover')
  const unavailable = reason => {
    manager.sync()
    assert.equal(row().disabled, true)
    assert.equal(row().value, reason)
    press('click-updRecover')
    assert.equal(menu.layer.key, 'updates')
  }
  assert.equal(row(), undefined)
  storage.values.pendingExchange = { name: 'unknown' }
  unavailable('Needs channel helper')
  library.channels.exchange = assert.fail
  menu.suspended = true
  unavailable('Close the game first')
  menu.suspended = false
  host.capture.pending.add(1)
  unavailable('Saving photo')
  host.capture.pending.clear()
  host.photos.writes.add(1)
  unavailable('Saving photo')
  host.photos.writes.clear()
  host.profiles.busy = true
  unavailable('Try again when idle')
  host.profiles.busy = false
  manager.sync()
  press('click-updRecover', true)
  assert.equal(menu.layer.key, 'updates')
  press('motion')
  press('click-updRecover')
  assert.equal(menu.layer.key, 'problem')
  assert.equal(menu.view().panel.title, 'Recovery paused')
  assert.deepEqual(storage.values.pendingExchange, { name: 'unknown' })
  assert.equal(calls.length, 0)
})
