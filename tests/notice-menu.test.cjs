'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { shortcut } = require('../src/console/keys.cjs')
const { controlsAvailable } = require('../src/console/commands.cjs')
const { safeVisit, noticeInput, noticeURL, noticeDisplay } = require('../src/console/teleos-updates.cjs')
const { data, origin, fixture, release } = require('./console-notices.cjs')

test('starting or closing a game clears the notice description when the panel is hidden', () => {
  const source = require('node:fs').readFileSync(require.resolve('../src/console/ui/panels.js'), 'utf8')
  const render = require('node:vm').runInNewContext(source + '\npanelRenderer', {
    settingsRenderer: () => ({ remember() {} }),
    ResizeObserver: class { observe() {} }
  })
  const attributes = new Map()
  const show = render({
    toggleAttribute(name, on) { if (on) attributes.set(name, ''); else attributes.delete(name) },
    removeAttribute(name) { attributes.delete(name) }
  })
  // Home passes false outside its Home phase, even if a panel had been open.
  for (const panel of [false, undefined, null]) {
    attributes.set('aria-describedby', 'noticeInstructions')
    assert.equal(show(panel), undefined)
    assert.ok(attributes.has('hidden'))
    assert.ok(!attributes.has('aria-describedby'))
  }
})

async function session({ offer = true, eligible = true } = {}) {
  const f = fixture({ online:offer })
  const home = { game: { id: 'example.test', title: 'Test', version: '1' }, media: new Map(), profiles: [], shops: [] }
  const menu = new ConsoleMenu(home, { values: {}, write: assert.fail }, 'windows-arm64')
  menu.notices = await f.open({ eligible })
  f.online = true
  const host = { ready: true, active: true, menu, controllers: { hub: { players: [] } } }
  return { f, menu, host }
}

test('keyboard, pointer and a screen reader can read the notice without changing any game update', async () => {
  const { menu, f } = await session()
  menu.screenReader = true
  const tab = () => shortcut({ code: 'Tab' }, 'home', false, menu)
  menu.software = { badge: '1 game' }
  assert.equal(menu.view().consoleNotice, data.version)
  assert.equal(menu.view().updateNotice, '1 game')
  menu.action('up')
  assert.equal(menu.focus, 'consoleBadge')
  menu.action('select')
  assert.equal(menu.view().consoleNotice, null)
  assert.equal(menu.layer.key, 'teleosOffer')
  assert.equal(menu.layer.focus, 'noticeNews')
  assert.match(menu.view().panel.title, /TeleOS 3\.0\.4 is available/)
  assert.match(menu.view().panel.detail, /3\.0\.3.*Build 100/)
  assert.equal(menu.view().panel.address, 'teleos.games/update-help')
  menu.action('select')
  assert.equal(menu.view().panel.text, data.summary)
  assert.equal(noticeURL(menu, 'noticeGuide'), undefined)
  menu.action(tab())
  assert.equal(menu.action('select'), 'noticeSource')
  assert.equal(noticeURL(menu, 'noticeSource'), origin.source + '/releases/tag/' + data.tag)
  menu.action('back')
  assert.equal(menu.layer.focus, 'noticeNews')
  menu.action(tab())
  assert.equal(menu.layer.focus, 'noticeHelp')
  menu.action('select')
  assert.equal(menu.layer.key, 'teleosHelp')
  assert.equal(menu.action('click-noticeGuide'), 'noticeGuide')
  assert.equal(noticeURL(menu, 'noticeGuide'), 'https://teleos.games/update-help')
  menu.action('back')
  assert.equal(noticeURL(menu, 'noticeGuide'), undefined)
  assert.equal(menu.layer.focus, 'noticeHelp')
  menu.action('back')
  assert.equal(menu.focus, 'consoleBadge')
  menu.action('down')
  const before = menu.focus
  menu.action('click-consoleBadge')
  menu.action('back')
  assert.equal(menu.focus, before)
  assert.equal(f.calls, 1)
  menu.action('click-consoleBadge')
  menu.action('click-noticeLater-' + data.build)
  assert.equal(menu.view().consoleNotice, null)
  assert.equal(menu.view().updateNotice, '1 game')
  menu.action('click-consoleBadge')
  assert.equal(menu.layer, undefined)
  menu.notices = await f.open()
  assert.equal(menu.view().consoleNotice, null)
  menu.openSetting('system', 'teleosUpdates')
  assert.match(menu.view().panel.detail, /3\.0\.4 is available/)
  menu.action('back')
  assert.equal(menu.layer.focus, 'teleosUpdates')
})

test('a newer build of the same version identifies the build on Home and in System', async () => {
  const { menu, f } = await session({ offer: false })
  f.response = release({ version: '3.0.3' })
  await menu.notices.checkNow()
  assert.equal(menu.view().consoleNotice, 'Build 102')
  menu.action('click-consoleBadge')
  assert.match(menu.view().panel.title, /3\.0\.3 \(build 102\) is available/)
  menu.action('click-noticeHelp')
  assert.match(menu.view().panel.text, /close your game.*export your Gallery.*quit TeleOS/)
  menu.action('back')
  menu.action('click-noticeLater-102')
  assert.equal(menu.view().consoleNotice, null)
  menu.show('settings')
  menu.settingsNav.focus(menu, 'category-system')
  assert.equal(menu.view().panel.rows.find(row => row.key === 'teleosUpdates').value, 'Build 102 available')
})

test('System starts on, allows one-step opt-out and focuses Cancel before re-enabling', async () => {
  const { menu, host, f } = await session({ offer: false })
  menu.action('settings')
  menu.action('click-category-system')
  const row = menu.rows.find(item => item.key === 'teleosUpdates')
  assert.match(row.detail, /3\.0\.3.*Build 100/)
  assert.equal(menu.view().panel.consoleBadge, '')
  menu.action('click-teleosUpdates')
  assert.equal(menu.layer.key, 'teleosUpdates')
  assert.match(menu.view().panel.detail, /No successful check/)
  assert.match(menu.rows.find(r => r.key === 'noticeCheck').detail, /GitHub/)
  assert.equal(menu.rows.find(r => r.key === 'noticeAutomatic').value, 'On')
  menu.action('click-noticeAutomatic')
  assert.equal(menu.rows.find(r => r.key === 'noticeAutomatic').value, 'Off')
  menu.action('click-noticeEnable')
  menu.action('click-noticeAutomatic')
  assert.equal(menu.layer.key, 'teleosConsent')
  assert.equal(menu.layer.focus, 'back')
  assert.match(menu.view().panel.text, /GitHub.*IP address.*Nothing installs/)
  assert.equal(controlsAvailable(host), false)
  menu.action('select')
  assert.equal(menu.layer.focus, 'noticeAutomatic')
  assert.equal(f.calls, 0)
  assert.equal(f.writes, 1)
  menu.action('select')
  menu.action('down')
  menu.action('select')
  await turn()
  assert.equal(menu.layer.focus, 'noticeAutomatic')
  assert.equal(f.calls, 1)
  assert.equal(menu.notices.state.automatic, true)
  assert.match(menu.view().panel.detail, /Last successful check/)
  menu.action('select')
  assert.equal(menu.notices.state.automatic, false)
  menu.action('back')
  assert.equal(menu.layer.focus, 'teleosUpdates')
  assert.equal(menu.view().panel.consoleBadge, 'New')
  menu.action('select')
  menu.action('click-noticeCheck')
  await turn()
  assert.equal(f.calls, 2)
  assert.equal(menu.notices.state.automatic, false)
})

test('a full-screen controller can use the short address and Back, without handing consent to another connection', async () => {
  const { menu, host, f } = await session()
  const owner = { index: 0, token: 'first-connection' }
  const other = { index: 1, token: 'second-connection' }
  const { players } = host.controllers.hub
  players.push(owner, other)
  const pad = (key, player = owner) => {
    if (!noticeInput(host, player)) return
    const result = menu.action(key, true)
    noticeInput(host, player)
    return result
  }
  menu.displayMode(true, false)
  pad('up')
  pad('left')
  assert.equal(menu.focus, 'consoleBadge')
  pad('select')
  assert.equal(menu.layer.key, 'teleosOffer')
  assert.equal(controlsAvailable(host), false)
  pad('down', other)
  assert.equal(menu.layer.focus, 'noticeNews')
  pad('down')
  pad('select')
  assert.equal(menu.view().panel.address, 'teleos.games/update-help')
  assert.deepEqual(menu.items.map(item => item.key), ['back'])
  assert.equal(noticeURL(menu, 'noticeGuide'), undefined)
  assert.ok(!JSON.stringify(menu.view()).includes(owner.token))
  pad('back')
  assert.equal(menu.layer.focus, 'noticeHelp')
  pad('back')
  assert.equal(menu.focus, 'consoleBadge')
  menu.openSetting('system', 'teleosUpdates')
  menu.point('noticeAutomatic')
  pad('select')
  pad('select')
  pad('down')
  assert.equal(menu.layer.focus, 'noticeEnable')
  pad('select', other)
  assert.equal(menu.notices.state.automatic, false)
  players[0] = { index: 0, token: 'replacement' }
  pad('select', players[0])
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'teleosUpdates')
  assert.equal(menu.notices.state.automatic, false)
  assert.equal(f.calls, 1)
})

test('playing, text entry, suspension, reviews and an inactive app defer visible changes until safe', async () => {
  const { menu, host, f } = await session({ offer: false })
  assert.equal(safeVisit(host), true)
  for (const state of [{ ready:false },{ active:false },{ ending:true },{ transitioning:true },
    { sheetOpen:true },{ log:{} },{ compatibility:{} }]) assert.equal(safeVisit({ ...host, ...state }), false)
  for (const key of ['repository','updateReview','packageReview','teleosConsent','power','gameAccess']) {
    menu.layers = [{ key }]
    assert.equal(safeVisit(host), false)
  }
  menu.layers = []
  menu.phase = 'playing'
  const changed = []
  menu.notices.changed = () => { if (safeVisit(host)) changed.push(menu.view()) }
  await menu.notices.checkNow()
  assert.equal(menu.view().consoleNotice, null)
  assert.equal(safeVisit(host), false)
  menu.phase = 'home'
  menu.changing = true
  assert.equal(safeVisit(host), false)
  assert.equal(menu.view().consoleNotice, null)
  menu.changing = false
  menu.suspended = true
  assert.deepEqual(changed, [])
  assert.equal(menu.view().consoleNotice, data.version)
  menu.openSetting('system', 'teleosUpdates')
  const showing = noticeDisplay(menu)
  f.online = false
  assert.notEqual(noticeDisplay(menu), showing)
  assert.match(menu.view().panel.detail, /Offline.*\nLast successful check/)
  f.online = true
  menu.action('click-noticeNews')
  f.response = release({ kind:'withdrawn', updated:data.updated + 1, summary:'' })
  await menu.notices.checkNow()
  assert.equal(noticeURL(menu, 'noticeSource'), undefined)
  assert.doesNotMatch(menu.view().panel.text, /back up your library/)
  menu.action('back')
  assert.match(menu.view().panel.detail, /withdrew/)
})

test('ineligible desktop offers manual help and Boot has no desktop notice entry', async () => {
  const { menu, f } = await session({ eligible: false })
  menu.openSetting('system', 'teleosUpdates')
  assert.deepEqual(menu.items.map(r => r.key), ['noticeHelp'])
  assert.match(menu.view().panel.detail, /manual help/)
  assert.equal(menu.view().panel.address, 'teleos.games/update-help')
  menu.action('click-noticeCheck')
  menu.action('click-noticeAutomatic')
  assert.equal(f.calls, 0)
  menu.action('back')
  delete menu.notices
  assert.ok(!menu.rows.some(r => r.key === 'teleosUpdates'))
})

test('a manual retry retains focus and a stale Later button cannot hide another build', async () => {
  const { menu, f } = await session()
  menu.openSetting('system', 'teleosUpdates')
  const deferred = Promise.withResolvers()
  f.response = deferred.promise
  menu.action('click-noticeCheck')
  menu.restoreFocus()
  assert.equal(menu.layer.focus, 'noticeCheck')
  assert.equal(menu.rows.find(r => r.key === 'noticeCheck').busy, true)
  menu.action('select')
  await turn()
  assert.equal(f.calls, 2)
  deferred.resolve(release({ tag:'v3.0.4+build.103', build: 103, commit: '3'.repeat(40) }))
  await turn()
  menu.action('click-noticeLater-' + data.build)
  assert.equal(menu.layer.key, 'teleosUpdates')
  assert.equal(menu.notices.state.badge, data.version)
  menu.action('click-noticeLater-103')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.notices.state.badge, null)
})
