'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { UpdateManager } = require('../src/console/update-manager.cjs')
const { GitHubAccess } = require('../src/host/github-cli.cjs')
const { enabled } = require('../src/console/commands.cjs')
const { libraryFixture, source } = require('./update-fixture.cjs')

function setup(t, github) {
  const fixture = libraryFixture(t)
  const { storage, home, library } = fixture
  home.shops = []
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const copies = [], calls = []
  const host = { menu, library, ready: true, active: true, toast() {}, fail: assert.fail,
    window: { isDestroyed: () => false, isMinimized: () => false, isFullScreen: () => menu.full, isFocused: () => host.active } }
  const manager = new UpdateManager(host, input => calls.push(input), url => copies.push(url), undefined, github)
  host.present = () => manager.sync()
  function press(key, pad = false) {
    const effect = menu.action(key, pad)
    const result = effect?.type === 'update' ? manager.action(effect.key) : undefined
    manager.sync()
    return result
  }
  press('settings')
  press('click-category-updates')
  press('click-updates')
  return { ...fixture, host, menu, manager, copies, calls, press }
}

test('UPD-02 describe installed versions and the scope of each check before approval', t => {
  const { menu, calls, press } = setup(t)
  const option = key => menu.view().panel.rows.find(row => row.key === key)
  assert.match(menu.view().panel.detail, /^Check GitHub/)
  assert.match(option('updCheck').detail, /games and controllers/)
  assert.equal(option('updDaily').detail, 'Check approved game and controller sources daily on Home.')
  assert.match(option('updLogin').detail, /Start with the GitHub CLI option/)
  const entries = menu.view().panel.rows.filter(row => row.packageKind)
  assert.deepEqual(entries.map(row => [row.packageKind, row.detail, row.value, row.offer, row.notice]), [
    ['game', 'Game  ·  1.0', 'Installed', false, false],
    ['controller', 'Controller  ·  1.0', 'Installed', false, false]
  ])
  press('click-updItem-0', true)
  press('click-updMute', true)
  press('back', true)
  assert.equal(option('updItem-0').detail, 'Game  ·  1.0  ·  Muted')
  assert.match(menu.view().panel.detail, /mouse or keyboard/)
  assert.deepEqual(calls, [])
})

test('UPD-02 show previous check time, progress and changed-source warnings without combining permissions', t => {
  const { menu, calls } = setup(t)
  const software = menu.software
  software.data.last = Date.now()
  assert.match(menu.view().panel.detail, /^Last checked [^ ]+\. Open an item/)
  software.data.automatic = ['removed source']
  assert.match(menu.view().panel.text, /Sources changed/)
  software.message = 'Checking Fly…'
  assert.equal(menu.view().panel.detail, software.message)
  assert.deepEqual(calls, [])
})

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
  assert.match(menu.view().panel.text, /Built-in controllers update with TeleOS/)
  assert.doesNotMatch(menu.view().panel.text, /System → TeleOS updates/)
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
  const channels = library.channels
  library.channels = { readOnly: true, read: assert.fail }
  for (const channel of ['pinned', 'repository']) {
    storage.values.pendingExchange = { format: 2, channel }
    unavailable('Needs channel helper')
  }
  library.channels = channels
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

function loginFixture(t) {
  const prompts = [], lookups = []
  const access = new GitHubAccess(signal => {
    const lookup = Promise.withResolvers()
    lookups.push({ signal, ...lookup })
    return lookup.promise
  }, assert.fail)
  const github = { access, confirm: async options => {
    const answer = Promise.withResolvers()
    prompts.push({ options, ...answer })
    host.sheetOpen = true
    host.present()
    try {
      return await answer.promise
    } finally {
      host.sheetOpen = false
      host.present()
    }
  } }
  const context = setup(t, github)
  const { host, menu } = context
  const row = key => menu.view().panel.rows.find(r => r.key === key)
  async function accept() {
    prompts.at(-1).resolve({ response: 1 })
    await new Promise(resolve => setImmediate(resolve))
    return lookups.at(-1)
  }
  return { ...context, prompts, lookups, row, access, accept }
}

test('UPD-02 only a windowed desktop may approve GitHub CLI access, with Cancel first', async t => {
  const { prompts, row, lookups, menu, press, calls, storage, accept, access } = loginFixture(t)
  assert.equal(row('updLogin').value, 'Off')
  await press('click-updLogin', true)
  menu.displayMode(false, true)
  await press('click-updLogin')
  menu.displayMode(false, false)
  assert.equal(prompts.length, 0)
  const cancel = press('click-updLogin')
  const { options } = prompts[0]
  assert.equal(options.defaultId, 0)
  assert.equal(options.cancelId, 0)
  assert.deepEqual(options.buttons, ['Cancel', 'Enable Access'])
  assert.match(options.detail, /automatic checks/)
  prompts[0].resolve({ response: 0 })
  await cancel
  assert.equal(lookups.length, 0)
  const enable = press('click-updLogin')
  const lookup = await accept()
  assert.equal(row('updLogin').label, 'Cancel login check')
  assert.ok(row('updCheck').disabled && row('updDaily').disabled)
  lookup.resolve(Buffer.from('test-login'))
  await enable
  assert.equal(row('updLogin').value, 'On')
  assert.equal(row('updDaily').value, 'Off')
  assert.equal(lookups.length, 1)
  press('click-updCheck')
  assert.match(menu.view().panel.text, /Direct checks use your GitHub CLI login/)
  assert.equal(menu.layer.focus, 'back')
  assert.doesNotMatch(JSON.stringify([menu.view(), storage.values]), /test-login|Authorization/)
  press('back')
  await press('click-updLogin')
  assert.equal(prompts.length, 2)
  assert.equal(access.approval, undefined)
  assert.equal(row('updLogin').value, 'Off')
  press('click-updCheck')
  assert.match(menu.view().panel.text, /without signing in/)
  assert.equal(calls.length, 0)
})

test('UPD-02 discard late desktop answers and cancel pending CLI validation when the window changes', async t => {
  for (const effect of ['blur', 'display', 'controller', 'back', 'library', 'close']) {
    for (const waiting of [false, true]) {
      const { host, prompts, lookups, access, menu, press, manager, library, accept } = loginFixture(t)
      const enable = press('click-updLogin')
      if (waiting) await accept()
      if (effect === 'blur') host.active = false
      if (effect === 'display') menu.displayMode(false, true)
      if (effect === 'controller') press('down', true)
      if (effect === 'back') press('back')
      if (effect === 'library') library.refresh()
      if (effect === 'close') manager.close()
      manager.sync()
      if (!waiting) prompts[0].resolve({ response: 1 })
      else {
        assert.ok(lookups[0].signal.aborted, effect)
        lookups[0].resolve(Buffer.from('late-login'))
      }
      await enable
      assert.equal(lookups.length, Number(waiting), effect)
      assert.equal(access.approval, undefined, effect)
      assert.ok(!menu.checkingLogin)
    }
  }
})

test('UPD-02 cancel the CLI check in place, suppress diagnostic details and revoke on quit', async t => {
  const { menu, press, access, manager, accept } = loginFixture(t)
  const attempt = press('click-updLogin')
  const first = await accept()
  await press('click-updLogin')
  assert.ok(first.signal.aborted)
  first.resolve(Buffer.from('late-login'))
  await attempt
  assert.equal(access.approval, undefined)
  const next = press('click-updLogin')
  const second = await accept()
  second.reject(new Error('private diagnostic'))
  await next
  assert.equal(menu.layer.key, 'problem')
  assert.doesNotMatch(JSON.stringify(menu.view()), /private diagnostic/)
  press('back')
  const done = press('click-updLogin')
  const third = await accept()
  third.resolve(Buffer.from('test-login'))
  await done
  const approval = access.approval
  manager.close()
  assert.ok(approval.aborted)
  assert.equal(access.approval, undefined)
})
