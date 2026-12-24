'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { shopRevision } = require('../src/runtime/shops.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const { GalleryPermissions, publicSlots } = require('../src/runtime/shop-permissions.cjs')
const { address, remote, market } = require('./storefront.cjs')
const { revised } = require('./public-gallery.cjs')

const options = { active: () => true, signal: new AbortController().signal, now: () => 100 }
const changed = { commit: revised, xml: market({ version: '2' }) }
function fixture(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'public-shops-'))
  let storage, subscriptions
  const close = () => {
    subscriptions?.close()
    storage?.close()
    subscriptions = storage = undefined
  }
  t.after(() => { close(); fs.rmSync(base, { recursive: true, force: true }) })
  return async (count = 1) => {
    close()
    storage = openStorage(base)
    const shops = Array.from({ length: count }, (_, i) => ({ channel: 'included', id: 'sample.shop' + i }))
    const home = { shops: [...shops, { channel: 'example' }], media: new Map() }
    subscriptions = new LocalShops(home, storage)
    await subscriptions.open()
    const library = subscriptions.public
    const add = async (source = address, api = remote()) => {
      library.reader = api.reader
      const review = await library.prepare(source, options)
      return library.approve(review, options)
    }
    const file = digest => path.join(storage.publicShopFolder(), digest + '.json')
    const files = () => fs.readdirSync(storage.publicShopFolder()).sort()
    return { base, home, storage, library, add, file, files, subscriptions }
  }
}

test('SHOP-10 reopening restores only reviewed public shops and keeps the sample outside the limit', async t => {
  const open = fixture(t)
  const { library, add, home, storage } = await open()
  const api = remote()
  await assert.rejects(library.prepare(address, options))
  library.reader = api.reader
  const review = await library.prepare(address, options)
  assert.equal(review.listings, 1)
  assert.equal(library.size, 0)
  assert.equal(storage.values.publicShops, undefined)
  await assert.rejects(library.approve({ ...review }, options))
  assert.equal(home.shops.length, 2)
  const store = await library.approve(review, options)
  assert.equal(store.shop, home.shops[1])
  assert.deepEqual(api.reads, ['TeleOS-Shop.xml', 'art.png', 'shot.png'])
  assert.equal(api.checked.length, 2)
  assert.equal(store.checked, 100)
  assert.equal(home.localShops.count, 2)
  assert.equal(home.publicShops.descriptors[0].source, address)
  assert.equal(home.media.size, 2)
  assert.equal(store.shop.key, store.key)
  assert.equal(store.shop.channel, 'public')
  assert.ok(Object.isFrozen(store.shop.items))
  assert.deepEqual(shopRevision(store.shop), store.revision)
  await assert.rejects(library.approve(review, options))
  await assert.rejects(library.prepare(address.toUpperCase().replace('HTTPS://GITHUB.COM', 'https://github.com'), options))
  await assert.rejects(add(address + '-alias'))
  const another = await add(address + '-other', remote({ origin: { repository: '999' } }))
  assert.equal(another.shop.id, store.shop.id)
  assert.notEqual(another.key, store.key)
  assert.equal(home.media.size, 2)
  const saved = store.shop
  const restored = await open(22)
  assert.equal(restored.home.localShops.count, 24)
  assert.equal(restored.home.publicShops.canAdd, false)
  assert.equal(restored.home.localShops.canAdd, false)
  assert.equal(restored.library.size, 2)
  assert.equal(restored.library.reader, null)
  assert.equal(store.shop, undefined)
  assert.deepEqual(restored.library.store(store.key).shop, saved)
  await assert.rejects(restored.add(address + '-third', remote({ origin: { repository: '998' } })))
  restored.library.remove(restored.library.store(another.key))
  assert.equal(restored.home.media.size, 2)
  assert.equal(restored.home.localShops.canAdd, true)
  restored.library.remove(restored.library.store(store.key))
  assert.equal(restored.home.media.size, 0)
  assert.deepEqual(restored.files(), ['owner'])
})

test('SHOP-10 revalidate the exact source on approval and abandon stale navigation or failed writes', async t => {
  const { library, files, storage, home } = await fixture(t)()
  let service = remote()
  library.reader = (...args) => service.reader(...args)
  const review = await library.prepare(address, options)
  service = remote(changed)
  await assert.rejects(library.approve(review, options))
  assert.equal(library.size, 0)
  service = remote()
  const stale = await library.prepare(address, options)
  const controller = new AbortController()
  const pending = library.approve(stale, { ...options, signal: controller.signal })
  controller.abort()
  await assert.rejects(pending)
  const cancelled = await library.prepare(address, options)
  library.cancel()
  await assert.rejects(library.approve(cancelled, options))
  const ready = await library.prepare(address, options)
  await assert.rejects(library.approve(ready, { ...options, active: () => false }))
  await assert.rejects(library.approve(ready, options))
  const final = await library.prepare(address, options)
  const previous = { ...storage.values }
  storage.values.unrelated = 'a'.repeat(4 * 1024 * 1024)
  await assert.rejects(library.approve(final, options))
  delete storage.values.unrelated
  assert.deepEqual(storage.values, previous)
  assert.equal(library.size, 0)
  assert.equal(home.media.size, 0)
  assert.deepEqual(files(), ['owner'])
})

test('SHOP-04 verify against the live subscription, retire old media and reject silent replacement', async t => {
  const { storage, library, add, files, file } = await fixture(t)()
  const store = await add()
  const old = store.shop
  const gallery = storage.values.publicShops
  assert.equal(files().length, 3)
  await store.verify(old, options)
  assert.equal(storage.values.publicShops, gallery)
  library.reader = remote(changed).reader
  await assert.rejects(store.verify(old, options))
  const promise = store.refresh({ ...options, now: () => 200 })
  assert.throws(() => library.remove(store))
  await assert.rejects(store.refresh(options))
  assert.ok(await promise)
  assert.notEqual(store.shop, old)
  assert.equal(store.shop.version, '2')
  assert.equal(store.checked, 200)
  assert.throws(() => store.check(old))
  await assert.rejects(store.verify(old, options))
  await assert.rejects(store.verify(undefined, options))
  store.check(store.shop)
  assert.equal(files().length, 3)
  assert.equal(fs.existsSync(file(gallery.entries[0].revision.contents)), false)
  const current = store.shop
  assert.equal(await store.refresh({ ...options, now: () => 300 }), false)
  assert.equal(store.shop, current)
  assert.equal(store.checked, 300)
  storage.values.publicShops.checksum = '0'.repeat(64)
  await assert.rejects(store.refresh(options))
  assert.throws(() => store.check(current))
  assert.throws(() => library.remove(store))
})

test('SHOP-10 missing public media recovers at the same revision, missing history pauses refresh', async t => {
  const open = fixture(t)
  const first = await open()
  const store = await first.add()
  const { revision, history } = first.storage.values.publicShops.entries[0]
  fs.unlinkSync(first.file(revision.contents))
  assert.throws(() => store.check(store.shop))
  const second = await open()
  const active = second.library.store(store.key)
  assert.equal(active.shop, undefined)
  assert.equal(second.home.publicShops.descriptors[0].repairable, true)
  second.library.reader = remote().reader
  assert.ok(await active.refresh(options))
  assert.equal(active.shop.version, '1.0')
  assert.deepEqual(active.revision, revision)
  fs.unlinkSync(second.file(history))
  const third = await open()
  const broken = third.library.store(store.key)
  assert.equal(third.home.publicShops.descriptors[0].repairable, false)
  const api = remote(changed)
  third.library.reader = api.reader
  await assert.rejects(broken.refresh(options))
  assert.deepEqual(api.requests, [])
  third.library.remove(broken)
  assert.equal(third.library.size, 0)
})

test('SHOP-10 corrupted public records do not replace unrelated data or authorize new shops', async t => {
  const open = fixture(t)
  const first = await open()
  const store = await first.add()
  const source = first.file(store.revision.contents)
  fs.writeFileSync(source, 'unexpected')
  const second = await open()
  const broken = second.library.store(store.key)
  assert.equal(broken.shop, undefined)
  second.library.reader = remote().reader
  await assert.rejects(broken.refresh(options))
  second.library.remove(broken)
  assert.equal(fs.readFileSync(source, 'utf8'), 'unexpected')
  second.storage.values.publicShops.checksum = '1'.repeat(64)
  second.storage.write()
  const third = await open()
  assert.equal(third.library.blocked, true)
  assert.equal(third.home.localShops.canAdd, false)
  assert.equal(third.home.localShops.blocked, false)
  await assert.rejects(third.add())
  assert.equal(third.storage.values.publicShops.checksum, '1'.repeat(64))
})

test('SHOP-10 remove offline and clear only the chosen shop’s permissions in the registration write', async t => {
  const { home, library, storage, add } = await fixture(t)()
  const one = await add()
  const two = await add(address + '-other', remote({ origin: { repository: '999' } }))
  const trust = new ShopTrust(storage)
  trust.save(one.shop, true)
  trust.save(two.shop, true)
  const slots = publicSlots(one.revision)
  const permissions = new GalleryPermissions(storage, () => shopRevision(one.shop), slots.access)
  permissions.enable(shopRevision(one.shop))
  storage.values[slots.checks] = { optedIn: true }
  storage.values.gameRecords = { keep: true }
  storage.write()
  const old = one.shop
  const state = structuredClone(storage.values)
  library.reader = null
  storage.values.unrelated = 'b'.repeat(4 * 1024 * 1024)
  assert.throws(() => library.remove(one))
  delete storage.values.unrelated
  assert.deepEqual(storage.values, state)
  assert.equal(one.shop, old)
  library.remove(one)
  assert.equal(one.shop, undefined)
  assert.equal(trust.trusted(old), false)
  assert.equal(trust.trusted(two.shop), true)
  assert.deepEqual(storage.values.gameRecords, { keep: true })
  assert.equal(home.shops.length, 3)
  for (const name of Object.values(slots)) assert.equal(storage.values[name], undefined)
  const fresh = await add()
  assert.equal(fresh.key, one.key)
  assert.equal(trust.trusted(fresh.shop), false)
  assert.throws(() => library.remove(one))
  await assert.rejects(one.verify(old, options))
  assert.throws(() => permissions.enable(shopRevision(old)))
})

function sparseShop(pinned) {
  return remote({ xml: market({ transform: text => {
    const sparse = text.replace(' id="example.one"', '').replace(/<identity .*<\/subdirectory>/, '')
    return pinned ? sparse : sparse.replace(/<commit>.*<\/commit>/, '')
  } }) })
}

test('SHOP-04 retain verified IDs and branch through reopening without turning an open recommendation into a pin', async t => {
  const { lookupEntry, rollingEntry, shopEntry } = require('../src/runtime/shops.cjs')
  const { repository } = require('./repository.cjs')
  const { pinnedListing } = require('../src/updates/listing.cjs')
  const { sourceReview } = require('../src/updates/catalog-schedule.cjs')
  for (const pinned of [true, false]) {
    const open = fixture(t)
    const { add, files, storage } = await open()
    const service = sparseShop(pinned)
    const store = await add(address, service)
    const initial = store.shop
    const entry = Object.values(initial.items)[0]
    assert.equal(entry.packageID, undefined)
    assert.ok(lookupEntry(initial, entry))
    assert.equal(shopEntry(initial, entry), undefined)
    assert.equal(rollingEntry(initial, entry), undefined)
    assert.deepEqual(service.listings.requests, [])
    const api = repository()
    const config = { ...options, ...api.settings, repositories: api.settings.reader, now: () => 1000 }
    await assert.rejects(store.identify(initial, { ...entry }, config))
    assert.deepEqual(api.requests, [])
    const history = storage.values.publicShops.entries[0].history
    const { shop, item, preview } = await store.identify(initial, entry, config)
    assert.notEqual(storage.values.publicShops.entries[0].history, history)
    assert.equal(store.checked, 100)
    assert.equal(store.shop, shop)
    assert.equal(lookupEntry(shop, entry), undefined)
    assert.equal(item.packageID, 'example.one')
    assert.equal(preview.release.id, item.packageID)
    assert.equal(item.entryID, entry.entryID)
    assert.deepEqual(item.identity, { owner: '123', repository: '456' })
    assert.equal(files().length, 3)
    assert.equal(!!rollingEntry(shop, item), !pinned)
    assert.equal(!!shopEntry(shop, item), pinned)
    assert.equal(sourceReview(shop, store.revision).permit(item), pinned)
    assert.deepEqual(api.transfers, [])
    await assert.rejects(store.identify(initial, entry, config))
    const restored = await open()
    const retained = restored.library.store(store.key)
    const current = retained.shop
    assert.deepEqual(current, shop)
    const card = current.items['example.one']
    assert.equal(!!rollingEntry(current, card), !pinned)
    const moved = repository({ revision: { branch: 'different' } })
    const spec = shopEntry(current, card) || rollingEntry(current, card)
    assert.equal(spec.review[0], 'main')
    await assert.rejects(pinnedListing(spec, moved.settings))
    if (!pinned) {
      restored.library.reader = service.reader
      await assert.rejects(retained.identify(current, card, { ...config, repositories: moved.settings.reader }))
      assert.equal(retained.shop, current)
    }
  }
})

test('SHOP-04 reject interrupted previews and preserve the former source history after failed writes', async t => {
  const { repository } = require('./repository.cjs')
  const { storage, add, files } = await fixture(t)()
  const store = await add(address, sparseShop(false))
  const shop = store.shop
  const item = Object.values(shop.items)[0]
  const before = structuredClone(storage.values)
  const original = files()
  let active = true
  const api = repository({ recheck: () => { active = false } })
  const config = { ...options, active: () => active, repositories: api.settings.reader }
  await assert.rejects(store.identify(shop, item, config))
  assert.equal(store.shop, shop)
  assert.deepEqual(files(), original)
  active = true
  storage.values.unrelated = 'a'.repeat(4 * 1024 * 1024)
  await assert.rejects(store.identify(shop, item, { ...config, repositories: repository().settings.reader }))
  delete storage.values.unrelated
  assert.deepEqual(storage.values, before)
  assert.equal(store.shop, shop)
  assert.deepEqual(files(), original)
})

test('SHOP-16 publish a preview and its newly identified package together, including later revisions', async t => {
  const { PreviewShelf } = require('../src/console/preview-shelf.cjs')
  const { repository, next } = require('./repository.cjs')
  const open = fixture(t)
  const { storage, home, add, files } = await open()
  const shelf = new PreviewShelf(home, storage)
  const previews = () => fs.readdirSync(storage.previewFolder()).sort()
  const store = await add(address, sparseShop(false))
  const initial = store.shop
  const entry = Object.values(initial.items)[0]
  const first = repository()
  const config = { ...options, repositories: first.settings.reader, now: () => 1000 }
  const { shop, item } = await shelf.identify(store, initial, entry, config)
  assert.equal(shelf.display(shop, item).preview.details, 1000)
  assert.equal(previews().length, 2)
  const before = structuredClone(storage.values)
  const previous = [files(), previews()]
  const api = repository({ revision: { commit: next } })
  const update = { ...config, repositories: api.settings.reader, now: () => 2000 }
  storage.values.unrelated = 'a'.repeat(4 * 1024 * 1024)
  await assert.rejects(shelf.identify(store, shop, item, update))
  delete storage.values.unrelated
  assert.deepEqual([files(), previews()], previous)
  assert.deepEqual(storage.values, before)
  assert.equal(store.shop, shop)
  shelf.clear()
  assert.equal(shelf.display(shop, item).preview.details, 1000)
  const latest = await shelf.identify(store, shop, item, update)
  assert.equal(shelf.display(latest.shop, latest.item).preview.details, 2000)
  assert.notEqual(storage.values.publicShops.entries[0].history, before.publicShops.entries[0].history)
  const refresh = await shelf.identify(store, latest.shop, latest.item, { ...update, now: () => 3000 })
  assert.equal(refresh.shop, latest.shop)
  assert.equal(shelf.display(latest.shop, latest.item).preview.details, 3000)
  const restored = await open()
  const card = restored.library.store(store.key).shop
  const offline = new PreviewShelf(restored.home, restored.storage)
  assert.equal(offline.display(card, card.items[item.id]).preview.details, 3000)
  assert.deepEqual([...first.transfers, ...api.transfers], [])
})
