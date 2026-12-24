'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { receipts } = require('../updates/receipts.cjs')
const { transport, games, pad } = require('./listing.cjs')
const { until, read } = require('./renderer.cjs')

async function verifyExports(desktop, { paint, keys, changed }) {
  const { menu, contents, storage, library } = desktop
  const { packages, catalogChecks: checks } = menu
  const shop = menu.shops.gallery
  const api = transport(shop)
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const choose = async () => {
    assert.equal(menu.layer.key, 'packageReview')
    const action = menu.layer.action
    await click(action)
    await packages.finished
  }
  const listing = async i => {
    await send('home')
    await send('shop')
    await click('store-0')
    await click('item-' + i)
    assert.equal(menu.layer.key, 'listing')
    assert.equal(menu.shops.selected?.id, i === 5 ? pad.id : games[i].id)
  }
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !checks.reader)
  checks.reader = api.reader
  await send('shop')
  await click('shops')
  if (!library.channels.mark) {
    assert.ok(!menu.items.some(row => row.key === 'pkgEnable'))
    await listing(0)
    assert.ok(!menu.items.some(row => row.key === 'pkgInstall'))
    await send('home')
    checks.reader = null
    return { pinnedGame: false, pinnedController: false }
  }
  assert.ok(!packages.status().enabled)
  await click('pkgEnable')
  assert.equal(menu.layer.focus, 'back')
  const stale = menu.layer.action
  await send('select')
  await click('pkgEnable')
  await click(stale)
  assert.equal(api.requests.length, 0)
  await choose()
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!packages.status().enabled && !desktop.capture.permitted())
  await until(contents, function allowPad() {
    return document.querySelector('#panelTitle')?.textContent === 'Allow controller installs?'
  })
  await paint(contents, 'padAccess')
  await choose()
  assert.equal(menu.layer.key, 'shops')
  assert.ok(packages.status().enabled)
  assert.equal(api.requests.length, 2)
  await listing(5)
  const item = menu.shops.selected
  assert.ok(!packages.status(item).saved)
  await click('pkgApprove')
  await until(contents, function names() {
    return document.querySelector('.updateSources')?.textContent.includes('github.com/example/trail') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'packageSource')
  await choose()
  assert.equal(menu.layer.checked, false)
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!menu.items.some(row => row.key === menu.layer.action))
  await click(menu.layer.action)
  assert.ok(!packages.status(item).saved)
  await until(contents, function disabled() {
    return document.querySelector('.choice[role=checkbox]')?.getAttribute('aria-checked') === 'false' &&
      document.querySelector('[data-id^="pkgAccept"]')?.disabled &&
      document.querySelector('.updateSources')?.textContent.includes('Repository ID 461')
  })
  await paint(contents, 'packageReview')
  keys(contents, 'PageDown')
  await until(contents, function sourceDetails() { return document.querySelector('.description')?.scrollTop > 0 })
  await click(menu.layer.toggle)
  await until(contents, function checked() {
    return document.querySelector('.choice[role=checkbox]')?.getAttribute('aria-checked') === 'true' &&
      document.querySelector('.description')?.scrollTop > 0 &&
      !document.querySelector('[data-id^="pkgAccept"]').disabled
  })
  await paint(contents, 'packageChecked')
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!packages.status(item).saved)
  await send('motion')
  async function approve() {
    await click('pkgApprove')
    await choose()
    assert.equal(menu.layer.checked, false)
    await click(menu.layer.toggle)
    await choose()
    assert.ok(packages.status(item).saved)
    assert.ok(!menu.home.profiles.some(p => p.id === pad.id))
  }
  await approve()
  const count = api.requests.length
  checks.reader = null
  await click('pkgRevoke')
  assert.ok(!packages.status(item).saved)
  assert.equal(api.requests.length, count)
  checks.reader = api.reader
  await approve()

  const virtual = desktop.controllers.mode === 'virtual'
  if (virtual) await require('./package-pad.cjs').controllerExport(desktop, { api, paint, changed })
  else {
    await click('pkgInstall')
    await choose()
    assert.equal(menu.layer.checked, false)
    await click(menu.layer.toggle)
    await choose()
  }
  assert.equal(menu.layer.key, 'listing')
  assert.equal(api.downloads.length, 0)
  assert.ok(menu.home.profiles.some(p => p.id === pad.id))
  const folder = path.join(storage.controllerFolder(), pad.name)
  assert.equal(library.channels.read(folder), 'pinned')
  assert.deepEqual(fs.readdirSync(folder), ['Controller.xml'])
  assert.ok(receipts(storage).get(pad.id).xmlOnly)

  await listing(0)
  await click('pkgInstall')
  await choose()
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!menu.layer.model.check && packages.status(menu.shops.selected).trusted)
  assert.equal(api.downloads.length, 0)
  await until(contents, function trustedGame() {
    return document.querySelector('.description')?.textContent.includes('Trusted for games')
  })
  await paint(contents, 'trustedGame')
  await choose()
  assert.deepEqual(api.downloads, ['cover.png', 'index.html', 'notes.html', 'scene.png'])
  assert.equal(menu.layer.key, 'listing')
  assert.ok(menu.items.some(row => row.key === 'play'))
  const game = games[0]
  assert.equal(library.channels.read(path.join(storage.cartridgeFolder(), game.id)), 'pinned')
  assert.equal(receipts(storage).get(game.id).commit, game.commit)
  await click('play')
  assert.equal(desktop.live?.cartridge.metadata.id, game.id)
  await until(desktop.live.game.contents, function started() {
    return TeleOS.id === 'example.solar-sketch' && document.body.textContent.includes('Installation test')
  })
  await read(desktop.live.game.contents, function record() { localStorage.setItem('rounds', '12') })
  await desktop.stop()
  await send('home')
  if (virtual) await require('./package-pad.cjs').trustedExport(desktop, { changed, listing, paint })
  await require('./package-update.cjs').verifyUpdates(desktop, { changed, listing, choose, paint, virtual })
  checks.reader = null
  return { pinnedGame: true, pinnedController: true, padInstalls: virtual, pinnedUpdates: true, shopOffers: true }
}

module.exports = { verifyExports }
