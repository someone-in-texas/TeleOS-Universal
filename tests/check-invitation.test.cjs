'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { setImmediate: turn } = require('node:timers/promises')
const { openStorage } = require('../src/console/storage.cjs')
const { read } = require('../src/updates/preferences.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { UpdateManager } = require('../src/console/update-manager.cjs')
const { shortcut } = require('../src/console/keys.cjs')
const { controlsAvailable } = require('../src/console/commands.cjs')
const { libraryFixture, source, padSource } = require('./update-fixture.cjs')
const { fixture } = require('./console-notices.cjs')

async function desktop(t, target = 'linux-arm64', offlineChecks = false) {
  const local = libraryFixture(t)
  const { storage, home, library } = local
  home.shops = []
  const calls = [], messages = []
  const menu = new ConsoleMenu(home, storage, target)
  const consoleReader = fixture({ online: false })
  menu.notices = await consoleReader.open()
  const host = { menu, library, offlineChecks, ready: true, active: true, profiles: { refresh() {} }, toast: text => messages.push(text), fail: assert.fail,
    window: { isDestroyed: () => false, isMinimized: () => false, isFullScreen: () => menu.full,
      isFocused: () => host.active } }
  const manager = new UpdateManager(host, input => {
    calls.push(input)
    throw new Error('Offline fixture')
  })
  const { software } = manager
  host.present = () => manager.sync()
  function press(key, pad = false) {
    const effect = menu.action(key, pad)
    if (effect?.type === 'update') manager.action(effect.key)
    manager.sync()
  }
  function start(version = '3.0.4') {
    software.version = version
    manager.launch()
  }
  function settings() {
    press('settings')
    press('click-category-updates')
    press('click-updates')
    assert.equal(menu.layer?.key, 'updates')
  }
  return { ...local, menu, host, manager, software, consoleReader, calls, messages, start, press, settings,
    row: key => menu.view().panel.rows.find(row => row.key === key) }
}

for (const target of ['windows-x64', 'windows-arm64', 'linux-x64', 'linux-arm64']) {
  test(target + ' starts on Not now, Back defers through restarts, only an upgrade can ask again', async t => {
    const { start, press, menu, calls, software, storage, host, manager } = await desktop(t, target)
    start()
    assert.equal(menu.layer?.key, 'packageChecks')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(controlsAvailable(host), false)
    const panel = menu.view().panel
    assert.deepEqual(panel.rows.map(row => row.label), ['Yes', 'Not now', 'No'])
    assert.match(panel.text, /Nothing installs automatically/)
    assert.deepEqual(panel.sources.map(item => item.source), [source, padSource])
    assert.equal(software.automatic, false)
    assert.equal(menu.notices.state.automatic, true)
    assert.equal(await manager.daily(), undefined)
    assert.deepEqual(calls, [])
    press('select')
    for (const version of ['3.0.3', '3.0.4', '3.0.4+105']) {
      start(version)
      assert.equal(menu.layer, undefined)
    }
    start('3.0.10')
    assert.equal(menu.layer.key, 'packageChecks')
    press('back')
    assert.equal(storage.values.packageChecks, '3.0.10')
    start('3.0.10')
    assert.equal(menu.layer, undefined)
    assert.deepEqual(calls, [])
  })
}

test('reviewing the list, hovering over Yes or pressing Enter on a source cannot grant access', async t => {
  const { start, press, menu, calls, software } = await desktop(t)
  start()
  press('hover-' + menu.layer.action)
  assert.equal(menu.layer.focus, 'back')
  const tab = shift => press(shortcut({ code: 'Tab', key: 'Tab', shift }, 'home', false, menu))
  tab(true)
  assert.equal(menu.layer.focus, menu.layer.action)
  tab(true)
  assert.equal(menu.layer.focus, 'checkSources')
  press('select')
  assert.equal(menu.layer.key, 'packageChecks')
  assert.equal(software.automatic, false)
  assert.deepEqual(calls, [])
  tab(false)
  assert.equal(menu.layer.focus, menu.layer.action)
  press('hover-checkSources')
  assert.equal(menu.layer.focus, 'checkSources')
  press('back')
  assert.equal(menu.layer, undefined)
  assert.deepEqual(calls, [])
})

test('No explains the shared settings path, never asks again and leaves console checks independent', async t => {
  const { start, press, settings, row, menu, calls, software, storage, consoleReader } = await desktop(t)
  start()
  press('down')
  press('select')
  assert.equal(menu.layer.key, 'problem')
  assert.match(menu.view().panel.text, /Settings → Updates → Review updates → Game and controller checks/)
  assert.equal(storage.values.packageChecks, false)
  press('back')
  start('9.0.0')
  assert.equal(menu.layer, undefined)
  settings()
  assert.equal(row('noticeAutomatic').label, 'TeleOS checks')
  assert.equal(row('noticeAutomatic').value, 'On')
  assert.equal(row('updDaily').label, 'Game and controller checks')
  assert.equal(row('updDaily').value, 'Off')
  press('click-noticeAutomatic')
  assert.equal(row('noticeAutomatic').value, 'Off')
  press('click-noticeAutomatic')
  assert.equal(menu.layer.focus, 'back')
  press('select')
  assert.equal(row('noticeAutomatic').value, 'Off')
  press('click-noticeAutomatic')
  press('click-noticeEnable')
  assert.equal(row('noticeAutomatic').value, 'On')
  assert.equal(row('updDaily').value, 'Off')
  assert.deepEqual(calls, [])
  assert.equal(consoleReader.calls, 0)
  press('click-updDaily')
  assert.equal(menu.layer.key, 'updateReview')
  assert.equal(menu.layer.focus, 'back')
  press('click-' + menu.layer.action)
  await turn()
  assert.equal(software.automatic, true)
  assert.equal(row('updDaily').value, 'On')
  assert.equal(calls.length, 2)
  press('click-updDaily')
  assert.equal(software.automatic, false)
  assert.equal(storage.values.packageChecks, false)
  assert.equal(software.shouldAsk(), false)
})

test('Yes checks only the two displayed bindings and authorizes no installation, store refresh or login', async t => {
  const { start, press, menu, software, calls, storage, messages } = await desktop(t)
  menu.notices.automatic(false)
  start()
  const approved = menu.layer.request.items.map(item => item.binding)
  press('up')
  press('select')
  await turn()
  assert.equal(menu.layer, undefined)
  assert.match(messages[0], /checks are on/)
  assert.equal(software.automatic, true)
  assert.equal(storage.values.packageChecks, true)
  assert.deepEqual(software.data.automatic, approved)
  assert.deepEqual(calls, [{ source, kind: 'game' }, { source: padSource, kind: 'controller' }])
  assert.equal(menu.notices.state.automatic, false)
  assert.equal(software.loginEnabled, undefined)
  assert.equal(storage.values.pendingExchange, undefined)
  start('4.0.0')
  assert.equal(menu.layer, undefined)
  assert.equal(calls.length, 2)
})

test('a read-only helper can check the reviewed sources without enabling installs', async t => {
  const { start, press, menu, settings, software, calls, library } = await desktop(t)
  library.channels = { ...library.channels, readOnly: true }
  software.refresh()
  start()
  assert.equal(menu.layer.request.items.length, 2)
  press('click-' + menu.layer.action)
  await turn()
  settings()
  assert.match(menu.view().panel.text, /Checks only.*native channel helper/)
  assert.equal(software.automatic, true)
  assert.equal(library.channels.mark, undefined)
  assert.equal(library.channels.exchange, undefined)
  assert.deepEqual(calls, [{ source, kind: 'game' }, { source: padSource, kind: 'controller' }])
})

test('Yes with no helper remembers the choice, never grants access to current or future sources', async t => {
  const { start, press, software, menu, library, calls, row, manager, settings } = await desktop(t)
  const helper = library.channels
  library.channels = undefined
  software.refresh()
  start()
  assert.equal(menu.layer.request, undefined)
  assert.match(menu.view().panel.text, /channel helper/)
  press('click-' + menu.layer.action)
  assert.match(menu.view().panel.text, /No sources are approved.*channel helper/)
  assert.equal(software.needsReview, true)
  press('back')
  start('4.0.0')
  assert.equal(menu.layer, undefined)
  settings()
  assert.equal(row('updDaily').value, 'On')
  assert.match(row('updDaily').detail, /Review sources/)
  assert.ok(row('updSources').disabled)
  library.channels = helper
  software.refresh()
  assert.ok(!row('updSources').disabled)
  assert.equal(await software.daily(), false)
  assert.deepEqual(calls, [])
  press('click-updSources')
  assert.equal(menu.layer.focus, 'back')
  press('click-' + menu.layer.action)
  await turn()
  manager.sync()
  assert.equal(software.automatic, true)
  assert.equal(software.needsReview, false)
  assert.equal(row('updSources'), undefined)
  assert.equal(calls.length, 2)
})

test('offline startup records explicit Yes without checking a repository', async t => {
  const { menu, start, press, settings, row, software, calls } = await desktop(t, 'linux-arm64', true)
  start()
  assert.match(row(menu.layer.action).detail, /when online/)
  press('click-' + menu.layer.action)
  assert.equal(software.automatic, true)
  assert.equal(await software.daily(), false)
  settings()
  assert.ok(row('updCheck').disabled)
  assert.equal(row('updDaily').value, 'On')
  assert.match(menu.view().panel.detail, /session is offline/)
  assert.equal(software.review(false), undefined)
  assert.deepEqual(calls, [])
})

for (const mode of ['pad', 'full', 'blur', 'library']) {
  test('invitation discards a stale approval after ' + mode, async t => {
    const { start, press, menu, host, library, software, calls, manager } = await desktop(t)
    start()
    const old = menu.layer.action
    press('up')
    if (mode === 'pad') press('select', true)
    if (mode === 'full') menu.displayMode(true, false)
    if (mode === 'blur') host.active = false
    if (mode === 'library') library.refresh()
    manager.sync()
    host.active = true
    menu.displayMode(false, false)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.request, undefined)
    assert.notEqual(menu.layer.action, old)
    press('click-' + old)
    assert.equal(menu.layer.focus, 'back')
    press('click-' + menu.layer.action, mode === 'pad')
    assert.equal(software.needsReview, true)
    assert.equal(software.automatic, false)
    assert.deepEqual(calls, [])
  })
}

test('each choice survives reopening the library and only Yes saves approved bindings', async t => {
  for (const answer of ['Yes', 'Not now', 'No']) {
    const { base, storage, menu, start, press, software, calls } = await desktop(t, 'windows-x64', true)
    start()
    const approved = menu.layer.request.items.map(item => item.binding)
    const row = menu.view().panel.rows.find(row => row.label === answer)
    press('click-' + row.key)
    await turn()
    storage.close()
    const reopened = openStorage(base)
    try {
      assert.equal(reopened.values.packageChecks, answer === 'Not now' ? '3.0.4' : answer === 'Yes')
      assert.deepEqual(read(reopened).automatic, answer === 'Yes' ? approved : [])
      assert.equal(software.automatic, answer === 'Yes')
      assert.deepEqual(calls, [])
    } finally {
      reopened.close()
    }
  }
})

test('a failed choice write preserves the deferral and cannot grant network access', async t => {
  const { base, storage, menu, start, press, software, calls, messages } = await desktop(t)
  start()
  software.library.storage = { ...storage, write() { throw new Error('read-only library') } }
  press('click-' + menu.layer.action)
  await turn()
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(messages, [])
  assert.equal(software.automatic, false)
  assert.equal(storage.values.packageChecks, '3.0.4')
  assert.deepEqual(calls, [])
  storage.close()
  const reopened = openStorage(base)
  try {
    assert.equal(reopened.values.packageChecks, '3.0.4')
    assert.deepEqual(read(reopened).automatic, [])
  } finally {
    reopened.close()
  }
})

test('mutations after listing fail closed before any contact, without a false confirmation', async t => {
  const { menu, start, press, gameFile, software, calls, messages } = await desktop(t)
  start()
  fs.appendFileSync(gameFile, '\n')
  press('click-' + menu.layer.action)
  assert.equal(menu.layer.key, 'problem')
  assert.equal(software.automatic, false)
  assert.equal(software.needsReview, false)
  assert.deepEqual(calls, [])
  assert.deepEqual(messages, [])
})

test('skip Boot, previews, recovery and a game. Wait for the focused desktop before asking', async t => {
  const { menu, start, host, storage, manager, calls } = await desktop(t)
  const notices = menu.notices
  menu.notices = undefined
  start()
  menu.notices = notices
  host.smoke = true
  start()
  host.smoke = false
  menu.home.profilePreview = true
  start()
  menu.home.profilePreview = false
  host.live = {}
  start()
  host.live = undefined
  storage.values.pendingExchange = {}
  start()
  delete storage.values.pendingExchange
  host.active = false
  start()
  assert.equal(menu.layer, undefined)
  assert.equal(storage.values.packageChecks, undefined)
  host.active = true
  manager.sync()
  assert.equal(menu.layer?.key, 'packageChecks')
  assert.deepEqual(calls, [])
})
