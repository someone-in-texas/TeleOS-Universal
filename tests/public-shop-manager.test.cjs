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
const { CatalogChecks } = require('../src/console/catalog-checks.cjs')
const { galleryStore } = require('../src/runtime/shops.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { publicFiles } = require('./public-gallery.cjs')

async function setup(t, api = remote(), login) {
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
  const manager = menu.repositories = new RepositoryManager(host, null, library, login)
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
    if (['removePublicShop', 'removeGallery', 'site'].includes(result)) await host.management.action(result)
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
  return { library, menu, host, api, click, enter, accept, add, manage, dialogs, sites, storage, subscriptions }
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
  assert.equal(menu.layer.key, 'shops')
  assert.equal(menu.layer.kind, 'public')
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

test('SHOP-10 switching to a second source and back invalidates a removal without changing the catalog', async t => {
  const { host, library, menu, add, manage, click } = await setup(t)
  await add()
  await manage()
  const original = menu.shop
  const layer = menu.layer
  const records = menu.home.publicShops.descriptors
  records.push({ ...records[0], key: 'a'.repeat(64), available: false, repairable: false })
  let visited
  host.management.confirm = async () => {
    menu.action('down')
    visited = menu.layer.source
    assert.equal(menu.shops.managed, undefined)
    menu.action('up')
    menu.point('removePublicShop')
    return { response: 1 }
  }
  await click('removePublicShop')
  assert.equal(visited, records[1].key)
  assert.equal(menu.layer.key, 'shops')
  assert.notEqual(menu.layer, layer)
  assert.equal(menu.shops.managed, original)
  assert.equal(library.size, 1)
  assert.equal(menu.shops.trust.trusted(original), false)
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

test('SHOP-11 Discover uses a separate Gallery reader for manual subscriptions and forgets the old schedule', async t => {
  const { host, menu, storage, api, subscriptions, click, accept, dialogs } = await setup(t)
  const store = galleryStore(subscriptions, storage)
  const files = publicFiles()
  const checks = menu.catalogChecks = new CatalogChecks(host, store, files.reader, Date.now, subscriptions.public)
  t.after(() => checks.close())
  const add = async () => {
    menu.repositories.submit(menu.layer.editor, seed.source.toLowerCase())
    assert.equal(menu.layer.model.fields.at(-1).source, seed.source)
    await accept()
    assert.equal(menu.layer.model.button, 'Add Shop')
    await accept()
    assert.equal(menu.shop, store.shop)
    assert.equal(menu.shops.gallery, store.shop)
    assert.equal(menu.shops.trust.trusted(store.shop), false)
    assert.equal(checks.status, 'Off')
    await click('shops')
  }
  await add()
  await click('gameTrust')
  await accept()
  assert.equal(menu.shops.trust.trusted(store.shop), true)
  checks.schedule.save(checks.review, 1)
  assert.equal(checks.status, 'On')
  const first = store.shop
  await click('removeGallery', true)
  assert.equal(first, store.shop)
  menu.pad = false
  checks.reader = null
  await click('removeGallery')
  assert.equal(menu.layer.key, 'shop')
  assert.equal(menu.shops.gallery, undefined)
  assert.equal(checks.included, undefined)
  assert.equal(dialogs.length, 1)
  assert.equal(dialogs[0].defaultId, 0)
  assert.ok(dialogs[0].detail.includes(seed.source))
  assert.equal(storage.values.galleryChecks, undefined)
  await click('shops')
  assert.equal(menu.items.some(row => row.key === 'gameTrust'), false)
  checks.reader = files.reader
  await click('githubShop')
  await add()
  assert.equal(api.requests.length, 0)
  assert.equal(files.requests.length, 4)
})

test('SHOP-10 subscriptions remain anonymous while direct imports use the GitHub CLI', async t => {
  let signed = 0
  const login = { approval: new AbortController().signal, withRepository() { signed++ } }
  const { menu, enter, accept, library } = await setup(t, remote(), login)
  assert.equal(menu.view().panel.addressLabel, 'Public GitHub repository')
  enter()
  assert.doesNotMatch(JSON.stringify(menu.view()), /GitHub CLI/)
  await accept()
  assert.doesNotMatch(JSON.stringify(menu.view()), /GitHub CLI/)
  await accept()
  assert.equal(signed, 0)
  assert.equal(library.size, 1)
})
