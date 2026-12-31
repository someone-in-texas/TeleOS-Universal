'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { galleryStore, gallerySeed, galleryInstance } = require('../src/runtime/shops.cjs')
const { GalleryPermissions } = require('../src/runtime/shop-permissions.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const { CatalogSchedule, sourceReview } = require('../src/updates/catalog-schedule.cjs')
const { revised, xml, publicFiles } = require('./public-gallery.cjs')

const options = { active: () => true, signal: new AbortController().signal, now: () => 200 }
function fixture(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'membership-'))
  let original, shops
  function close() {
    shops?.close()
    original?.close()
    original = shops = undefined
  }
  t.after(() => { close(); fs.rmSync(root, { recursive: true, force: true }) })
  return async (count = 0) => {
    close()
    original = openStorage(root)
    const storage = { ...original }
    const other = Array.from({ length: count }, (_, i) => ({ channel: 'included', id: 'example.test' + i }))
    const home = { shops: [...other, { channel: 'example' }], media: new Map() }
    shops = new LocalShops(home, storage)
    await shops.open()
    const store = galleryStore(shops, storage)
    const trust = new ShopTrust(storage)
    const permissions = new GalleryPermissions(storage, () => gallerySeed(store.shop))
    const api = { ...options, ...publicFiles() }
    async function add() {
      const review = await store.prepare(seed.source, api)
      return store.approve(review, api)
    }
    const files = () => fs.readdirSync(storage.galleryFolder()).sort()
    return { storage, home, store, trust, api, add, files, permissions }
  }
}

test('SHOP-11 a manually added Gallery opens first, stays untrusted and does not inherit old grants', async t => {
  const open = fixture(t)
  let h = await open(1)
  const first = await h.add()
  const id = h.store.instance
  assert.match(id, /^[0-9a-f]{64}$/)
  assert.equal(galleryInstance(first), id)
  assert.equal(h.home.shops[0], first)
  assert.equal(h.home.localShops.count, 2)
  assert.equal(h.trust.trusted(first), false)
  assert.equal(h.home.media.size, 2)
  h.trust.save(first, true)
  h.permissions.enable(gallerySeed(first))
  new CatalogSchedule(h.storage).save(sourceReview(first), 100)
  h = await open()
  const old = h.store.shop
  assert.deepEqual(first, old)
  assert.equal(h.store.instance, id)
  assert.equal(h.trust.trusted(old), true)
  assert.equal(h.permissions.status(gallerySeed(old)).enabled, true)
  assert.equal(new CatalogSchedule(h.storage).enabled, true)
  assert.ok(h.storage.values.galleryChecksVersion)
  h.store.remove(old)
  assert.equal(h.storage.values.galleryChecksVersion, undefined)
  assert.equal(h.trust.trusted(old), false)
  assert.throws(() => h.trust.save(old, true))
  assert.equal(h.home.localShops.count, 0)
  assert.equal(h.home.media.size, 0)
  assert.deepEqual(h.files(), ['owner'])
  h = await open()
  assert.equal(h.store.shop, undefined)
  assert.equal(h.store.registered, false)
  assert.equal(h.store.blocked, false)
  const next = await h.add()
  assert.notEqual(h.store.instance, id)
  assert.equal(h.trust.trusted(next), false)
  assert.equal(h.permissions.status(gallerySeed(next)).enabled, false)
  assert.equal(new CatalogSchedule(h.storage).enabled, false)
  assert.equal(h.trust.trusted(old), false)
  assert.throws(() => h.store.remove(old))
  assert.throws(() => h.trust.save(old, true))
  h.trust.save(next, true)
  assert.equal(h.trust.trusted(old), false)
  await assert.rejects(h.add())
})

test('SHOP-10 stale reviews, cancellation, capacity and a failed write leave no active subscription', async t => {
  const open = fixture(t)
  const full = await open(24)
  await assert.rejects(full.add())
  assert.equal(full.api.requests.length, 0)
  const h = await open(23)
  const { store, api, storage } = h
  await assert.rejects(store.prepare(seed.source + '-mirror', api))
  const review = await store.prepare(seed.source, api)
  await assert.rejects(store.approve({ ...review }, api))
  store.cancel()
  await assert.rejects(store.approve(review, api))
  const stale = await store.prepare(seed.source, api)
  await assert.rejects(store.approve(stale, { ...api, active: () => false }))
  await assert.rejects(store.approve(stale, api))
  const before = structuredClone(storage.values)
  const write = storage.write
  storage.write = () => { throw new Error('Full volume') }
  await assert.rejects(h.add(), /Full volume/)
  assert.deepEqual(h.files(), ['owner'])
  assert.deepEqual(storage.values, before)
  assert.equal(h.home.localShops.count, 23)
  storage.write = write
  const shop = await h.add()
  assert.equal(h.home.localShops.canAdd, false)
  h.trust.save(shop, true)
  h.permissions.enable(gallerySeed(shop))
  new CatalogSchedule(storage).save(sourceReview(shop), 7)
  const saved = structuredClone(storage.values)
  const files = h.files()
  storage.write = () => { throw new Error('Full volume') }
  assert.throws(() => store.remove(shop), /Full volume/)
  assert.equal(store.shop, shop)
  assert.deepEqual(storage.values, saved)
  assert.deepEqual(h.files(), files)
  assert.equal(h.trust.trusted(shop), true)
  assert.equal(h.permissions.status(gallerySeed(shop)).enabled, true)
  assert.equal(new CatalogSchedule(storage).enabled, true)
})

test('SHOP-04 a manual refresh keeps the same membership and an unreadable cache never restores default trust', async t => {
  const open = fixture(t)
  let h = await open()
  const first = await h.add()
  const instance = h.store.instance
  const api = publicFiles({ commit: revised, xml: xml('1.4.0') })
  await h.store.refresh({ ...options, ...api })
  assert.equal(h.store.shop.version, '1.4.0')
  assert.equal(h.store.instance, instance)
  h = await open()
  assert.equal(h.store.instance, instance)
  assert.equal(h.trust.trusted(h.store.shop), false)
  h.trust.save(h.store.shop, true)
  const current = h.store.shop
  const file = path.join(h.storage.galleryFolder(), h.storage.values.galleryCatalog.cache + '.json')
  fs.writeFileSync(file, 'unknown')
  h = await open()
  assert.equal(h.home.localShops.count, 1)
  assert.equal(h.store.shop, undefined)
  assert.equal(h.store.registered, true)
  assert.equal(h.store.blocked, true)
  await assert.rejects(h.add())
  assert.throws(() => h.store.remove(current))
  h.store.remove(undefined)
  assert.equal(h.home.localShops.count, 0)
  assert.equal(h.trust.trusted(first), false)
  assert.equal(fs.readFileSync(file, 'utf8'), 'unknown')
  assert.equal(h.trust.trusted(await h.add()), false)
})
