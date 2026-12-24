'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { RepositoryManager } = require('../src/console/repository-manager.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { ShopManager } = require('../src/console/shop-manager.cjs')
const { ShopManagement } = require('../src/console/shop-management.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { address, remote, market } = require('./storefront.cjs')

async function setup(t, api = remote()) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'manage-public-'))
  const storage = openStorage(base)
  const home = { media: new Map(), profiles: [], game: { id: 'fixture.test' }, shops: [] }
  const subscriptions = new LocalShops(home, storage)
  await subscriptions.open()
  const library = subscriptions.public
  library.reader = api.reader
  const menu = new ConsoleMenu(home, storage, 'windows-arm64')
  const host = { menu, storage, navigation: 0, ready: true, active: true, library: {}, gamesManager: {},
    updates: { allowed: () => true }, capture: { pending: new Set() }, photos: {}, gallery: {},
    toast(message) { menu.toast = message },
    present() { manager.sync(); host.management.sync(); host.shopManager.sync() },
    window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false } }
  host.profiles = new ProfileManager(host)
  const dialogs = [], sites = []
  host.management = new ShopManagement(host, subscriptions, null,
    async value => { dialogs.push(value); return { response: 1 } },
    { copy: url => sites.push(url), open: () => assert.fail() })
  host.shopManager = new ShopManager(host)
  const manager = menu.repositories = new RepositoryManager(host, null, library)
  t.after(async () => {
    await manager.close()
    await host.shopManager.close()
    host.management.close()
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  async function click(key, pad = false) {
    host.navigation++
    const result = menu.action('click-' + key, pad)
    if (result?.type === 'repository') manager.action(result.key)
    if (['removePublicShop', 'site'].includes(result)) await host.management.action(result)
    if (['gameTrust', 'confirmTrust'].includes(result)) await host.shopManager.action(result)
    host.present()
    await manager.finished
  }
  const enter = () => manager.submit(menu.layer.editor, address)
  const accept = () => click(menu.layer.action)
  const add = async () => { enter(); await accept(); await accept() }
  const manage = async () => { await click('shops'); await click('managePublic-0') }
  menu.action('shop')
  await click('shops')
  await click('githubShop')
  return { library, menu, host, api, click, enter, accept, add, manage, dialogs, sites, storage }
}

test('SHOP-10 address review, single-use add and unchecked trust work without an install helper', async t => {
  const { library, menu, host, api, click, enter, accept, manage } = await setup(t)
  assert.equal(menu.layer.kind, 'shop')
  assert.equal(menu.view().panel.title, 'Add Shop from GitHub')
  const invalid = menu.layer.editor
  menu.repositories.submit(invalid, address + '?key=blocked')
  menu.repositories.submit(invalid, address)
  assert.ok(menu.layer.invalid)
  enter()
  assert.equal(menu.layer.key, 'repositoryReview')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(api.requests, [])
  const previous = menu.layer.action
  await accept()
  assert.equal(api.requests.length, 1)
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.model.button, 'Add Shop')
  assert.match(JSON.stringify(menu.view().panel), /Owner ID 910/)
  await click(previous)
  assert.equal(library.size, 0)
  await accept()
  assert.equal(api.requests.length, 2)
  assert.equal(menu.layer.key, 'shop')
  const shop = menu.shop
  assert.equal(menu.shops.gallery, undefined)
  assert.equal(menu.shops.trust.trusted(shop), false)
  await manage()
  assert.equal(menu.layer.key, 'publicShop')
  assert.equal(menu.items.find(row => row.key === 'gameTrust').checked, false)
  await click('gameTrust')
  const action = menu.layer.action
  assert.equal(menu.layer.key, 'trustReview')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.origin, address)
  host.active = false
  host.present()
  host.active = true
  await click(action)
  assert.equal(menu.shops.trust.trusted(shop), false)
  await click('gameTrust')
  await accept()
  assert.equal(menu.shops.trust.trusted(shop), true)
  library.reader = null
  await click('gameTrust')
  assert.equal(menu.shops.trust.trusted(shop), false)
  assert.equal(api.requests.length, 2)
})

test('SHOP-10 desktop removal needs a fresh choice and cancels stale dialogs while offline', async t => {
  const { library, menu, host, click, add, manage, dialogs } = await setup(t)
  await add()
  await manage()
  const shop = menu.shops.managed
  await click('removePublicShop', true)
  menu.pad = false
  menu.full = true
  await click('removePublicShop')
  assert.deepEqual(dialogs, [])
  menu.full = false
  library.reader = null
  const confirm = host.management.confirm
  for (const change of [() => { host.navigation++ }, () => { menu.pad = true }, () => { host.active = false }]) {
    host.management.confirm = async () => { change(); return { response: 1 } }
    await click('removePublicShop')
    assert.equal(menu.shops.managed, shop)
    assert.equal(library.size, 1)
    menu.pad = false
    host.active = true
  }
  host.management.confirm = confirm
  await click('removePublicShop')
  assert.equal(dialogs[0].cancelId, 0)
  assert.equal(dialogs[0].defaultId, 0)
  assert.ok(dialogs[0].detail.includes(address))
  assert.equal(menu.layer.key, 'shop')
  assert.equal(menu.shop, undefined)
  assert.equal(library.size, 0)
  assert.equal(menu.shops.data.notice, null)
})

test('SHOP-10 a pad, focus loss or a canceled source review never accepts the subscription', async t => {
  for (const step of [0, 1, 2]) {
    const { library, menu, host, click, enter, accept, api } = await setup(t)
    if (step) enter()
    if (step === 2) await accept()
    if (step === 1) { host.active = false; host.present() }
    else await click('back', true)
    assert.equal(menu.layer.key, 'shops')
    assert.equal(library.size, 0)
    assert.equal(api.requests.length, step === 2 ? 1 : 0)
  }
})

test('SHOP-14 a public access gate is displayed and confirmed independently without another GitHub check', async t => {
  const url = 'https://example.org/purchase'
  const api = remote({ xml: market({ fields: '<access type="purchase" url="' + url + '"/>' }) })
  const { library, menu, click, add, dialogs, sites } = await setup(t, api)
  await add()
  library.reader = null
  await click('store-0')
  await click('item-0')
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.view().panel.address, url)
  assert.ok(!menu.items.some(item => item.key.startsWith('pkg')))
  await click('site')
  assert.deepEqual(sites, [url])
  assert.equal(dialogs[0].defaultId, 0)
  assert.equal(api.requests.length, 2)
})
