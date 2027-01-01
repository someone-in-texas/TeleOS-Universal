'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { fixture, old, destination } = require('./source-move.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { PublicManager } = require('../src/console/public-manager.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { CatalogChecks } = require('../src/console/catalog-checks.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')
const { receipts } = require('../src/updates/receipts.cjs')

async function screen(t, config = {}) {
  const f = await fixture(t, config)
  const { h } = f
  h.home.publicShops = { descriptors: [...f.shops.displays()].map(row => row.descriptor), canAdd: true }
  h.home.localShops = { count: 1, limit: 24, canAdd: true }
  const menu = new ConsoleMenu(h.home, h.storage, 'linux-x64', config.boot)
  const links = []
  const host = { menu, library: h.library, storage: h.storage, active: true, ready: true, photos: {},
    toast(text) { menu.toast = text },
    updates: { allowed: () => host.active },
    window: { isFullScreen: () => menu.full, isDestroyed: () => false, isMinimized: () => false },
    present() { menu.packages.sync() } }
  menu.software = { busy: false, shopOffer() {} }
  host.profiles = new ProfileManager(host)
  const checks = menu.catalogChecks = new CatalogChecks(host, null, f.options.reader, Date.now, f.shops)
  const manager = menu.packages = new PublicManager(host, checks, url => links.push(url))
  t.after(() => { checks.close(); return manager.close() })
  function send(key, player) {
    const event = menu.action(key, !!player)
    if (event?.type === 'package') manager.action(event.key, player)
    host.present()
  }
  async function click(key) { send('click-' + key); await manager.finished }
  send('shop')
  await click('shops')
  assert.ok(menu.items.some(row => row.key === 'sourceChanges'))
  await click('sourceChanges')
  assert.equal(menu.layer.key, 'listing')
  assert.ok(menu.view().panel.listing.state.includes('Pending'))
  assert.ok(!menu.items.some(row => row.key === 'pkgInstall'))
  let time = 0
  const hub = new ControllerHub({ action: (key, index, token) => send(key, { index, token }) }, () => time)
  host.controllers = { hub }
  const frame = (button, token = 1) => hub.event({ kind: 'state', token,
    frame: { ...neutral, buttons: neutral.buttons.map((_, i) => Number(i === button)) } })
  function advance(ms = 1) { time += ms; hub.tick(); manager.tick() }
  function tap(button, token) { frame(button, token); frame(null, token); advance() }
  function pad() {
    menu.pad = menu.full = true
    hub.context({ active: true, playing: false, count: 4, panel: 'listing', usingPad: true })
    for (const token of [1, 2]) {
      hub.event({ kind: 'add', key: token, token, switchLayout: false })
      frame(null, token)
    }
    menu.point('pkgSource')
  }
  async function open(held = false) {
    assert.ok(menu.point('pkgSource'))
    frame(0)
    assert.equal(menu.layer.key, 'packagePad', menu.toast)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.view().panel.padReady, undefined)
    manager.presented(menu.layer.token)
    advance(300)
    if (!held) frame()
    await manager.finished
    const prompt = hub.consent
    assert.equal(menu.layer.key, 'packagePad', menu.toast)
    assert.equal(menu.view().panel.padReady, menu.layer.token)
    advance(300)
    assert.equal(prompt.phase, 'waiting')
    manager.presented(menu.layer.token)
    advance(220)
    assert.equal(prompt.phase, 'armed')
    assert.equal(menu.layer.focus, 'back')
    return prompt
  }
  return { f, menu, host, hub, manager, links, click, pad, tap, open, frame, advance }
}

test('SHOP-13 source changes open in a normal window with three deliberate links, acknowledgement and Cancel', async t => {
  const { menu, f, click, links, host } = await screen(t)
  menu.full = true
  await click('pkgSource')
  assert.equal(menu.layer.key, 'listing')
  menu.full = false
  await click('pkgSource')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(f.requests.length, 0)
  await click(menu.layer.action)
  assert.equal(menu.layer.focus, 'back')
  const stale = menu.layer.action
  const model = menu.view().panel
  assert.ok(model.summary.owner.includes('Verified'))
  assert.ok(model.fields.some(field => field.source === destination.pin))
  assert.equal(links.length, 0)
  for (const link of model.rows.filter(row => row.github)) await click(link.key)
  assert.deepEqual(links, [old.url, destination.url, destination.url + '/commit/' + destination.pin])
  await click(stale)
  assert.ok(f.item.sourcePending)
  await click(menu.layer.toggle)
  host.active = false
  host.present()
  assert.equal(menu.layer.key, 'listing')
  host.active = true
  await click('pkgSource')
  await click(menu.layer.action)
  await click(menu.layer.toggle)
  await click(stale)
  assert.ok(f.item.sourcePending)
  await click(menu.layer.action)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!f.item.sourcePending, menu.toast)
})

test('SHOP-13 a GitHub limit during confirmation preserves the pending review and installed copy', async t => {
  const { GitHubRateLimit } = require('../src/updates/github.cjs')
  const { f, menu, click } = await screen(t, { install: true })
  const reader = menu.catalogChecks.reader
  let limited = false
  menu.catalogChecks.reader = (...args) => {
    if (limited) throw new GitHubRateLimit()
    return reader(...args)
  }
  await click('pkgSource')
  await click(menu.layer.action)
  await click(menu.layer.toggle)
  limited = true
  await click(menu.layer.action)
  assert.equal(menu.layer.key, 'listing')
  assert.match(menu.toast, /request limit.*later/)
  assert.ok(f.item.sourcePending)
  assert.deepEqual(receipts(f.h.storage).get(f.id), f.installed)
  assert.equal(f.transfers.length, 0)
  limited = false
  await click('pkgSource')
  await click(menu.layer.action)
  assert.equal(menu.layer.focus, 'back')
  assert.ok(f.item.sourcePending)
})

test('SHOP-13 a new minimum version explains why a source review stopped and keeps the original channel', async t => {
  const { game } = require('./public-gallery.cjs')
  const { menu, f, click } = await screen(t, { install: true,
    game: game('2', 'example.one', '<minimumTeleOSVersion>9.0</minimumTeleOSVersion>') })
  await click('pkgSource')
  await click(menu.layer.action)
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.view().panel.listing.limit, 'Requires TeleOS 9.0')
  assert.ok(f.item.sourcePending && menu.rows.some(row => row.key === 'pkgSource' && row.disabled))
  assert.deepEqual(receipts(f.h.storage).get(f.id), f.installed)
})

test('Boot preview permission cannot bypass source review in full screen', async t => {
  const { menu, f, pad, open, tap, manager } = await screen(t, { trusted: true, boot: true })
  pad()
  assert.ok(menu.boot && menu.full && menu.catalogChecks.padCheck())
  assert.ok(!menu.catalogChecks.padCheck(menu.shops.selected))
  assert.ok(!menu.rows.some(row => ['catalogPreview', 'pkgInstall', 'pkgUpdate'].includes(row.key)))
  await open()
  tap(1)
  assert.ok(f.item.sourcePending)
  await open()
  tap(15)
  tap(0)
  await manager.finished
  assert.ok(!f.item.sourcePending, menu.toast)
  assert.ok(!receipts(f.h.storage).has(f.id))
})

test('SHOP-13 stopping a controller review during initial verification never arms a late result', async t => {
  const { menu, hub, f, manager, pad, tap, advance } = await screen(t, { trusted: true })
  pad()
  tap(0)
  const prompt = hub.consent
  assert.equal(prompt.phase, 'waiting')
  const token = menu.layer.token
  tap(1)
  assert.equal(prompt.phase, 'canceled')
  await manager.finished
  manager.presented(token)
  advance(1000)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(f.item.sourcePending && !manager.busy && !hub.consent)
})

test('SHOP-13 controller source review waits for paint, neutral, movement and fresh confirmation from one player', async t => {
  const { f, hub, menu, open, frame, pad, tap, manager } = await screen(t, { trusted: true, install: true })
  pad()
  const prompt = await open(true)
  assert.equal(menu.view().panel.rows[1].label, 'Accept New Source')
  assert.ok(menu.view().panel.summary.reason.includes('new home'))
  tap(15)
  assert.equal(prompt.install, false)
  tap(15, 2)
  assert.equal(prompt.install, false)
  tap(15)
  assert.equal(prompt.install, true)
  tap(2)
  assert.equal(prompt.detail, 0)
  assert.equal(prompt.install, false)
  const text = []
  for (let i = 0; i < menu.layer.pages.length; i++) {
    text.push(menu.view().panel.text)
    tap(15)
  }
  assert.ok(text.join(' ').includes(destination.pin))
  tap(2)
  assert.equal(menu.layer.focus, 'back')
  tap(15)
  tap(0, 2)
  assert.equal(prompt.phase, 'armed')
  frame(0)
  frame()
  manager.tick()
  await manager.finished
  assert.equal(prompt.phase, 'consumed', menu.toast)
  assert.equal(hub.consent, null)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!f.item.sourcePending)
  assert.deepEqual(receipts(f.h.storage).get(f.id), f.installed)
  const update = await open()
  assert.equal(menu.view().panel.rows[1].label, 'Update & Change Source')
  assert.match(menu.view().panel.text, /future updates/)
  tap(15)
  tap(0)
  await manager.finished
  assert.equal(update.phase, 'consumed', menu.toast)
  assert.equal(receipts(f.h.storage).get(f.id).source, destination.url)
})

for (const reason of ['back', 'disconnect', 'focus', 'keyboard', 'revocation', 'change input', 'cancel during check']) {
  test('SHOP-13 abandon controller source consent on ' + reason, async t => {
    const { f, hub, host, menu, open, pad, tap, manager, advance } = await screen(t, { trusted: true })
    pad()
    const prompt = await open()
    tap(15)
    if (reason === 'back') tap(1)
    if (reason === 'disconnect') hub.event({ kind: 'drop', token: 1 })
    if (reason === 'focus') host.active = false
    if (reason === 'keyboard') hub.desktop(false)
    if (reason === 'revocation') menu.shops.trust.save(f.shop, false)
    if (reason === 'change input') menu.full = false
    if (reason === 'cancel during check') { tap(0); tap(1) }
    advance()
    host.present()
    await manager.finished
    assert.equal(prompt.phase, 'canceled')
    assert.ok(f.item.sourcePending && !manager.busy)
    assert.equal(menu.layer.key, 'listing')
  })
}
