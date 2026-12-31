'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { fixture, destination, old, publication } = require('./source-move.cjs')
const { game } = require('./public-gallery.cjs')
const { Discovery } = require('../src/console/discovery.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const { sourceOffer } = require('../src/runtime/source-review.cjs')
const { lookupEntry, shopEntry, reviewedShop, shopSource } = require('../src/runtime/shops.cjs')
const { publicSlots, GalleryPermissions } = require('../src/runtime/shop-permissions.cjs')
const { sourceReview } = require('../src/updates/catalog-schedule.cjs')

test('SHOP-12 pending identity, preferences and immutable bytes survive cancellation, restart and acceptance', async t => {
  const f = await fixture(t, { setup(h, { shop }) {
    const discovery = new Discovery(h.home, h.storage)
    discovery.wish(shop, shop.items['example.one'])
    discovery.notifications(shop)
    discovery.enter(shop)
  } })
  assert.equal(f.requests.length, 0)
  assert.ok(f.item.sourcePending)
  assert.ok(shopSource(f.shop, f.item))
  assert.equal(shopEntry(f.shop, f.item), undefined)
  assert.equal(lookupEntry(f.shop, f.item), undefined)
  assert.throws(() => reviewedShop(f.shop, f.item))
  assert.equal(sourceReview(f.shop, f.store.revision).sources.length, 1)
  assert.ok(!shopSource({ ...f.shop }, f.item))
  assert.ok(!shopSource(f.shop, { ...f.item }))
  const prefs = structuredClone(f.h.storage.values.discover)
  const bytes = fs.readFileSync(f.cache())
  const check = () => {
    const data = new Discovery(f.h.home, f.h.storage)
    assert.equal(data.selected, f.shop)
    assert.ok(data.wishlist.contains(f.shop, f.item))
    assert.equal(data.wishlist.matches(f.h.home.shops)[0].listing, f.item)
    assert.equal(data.state(f.shop).quiet, true)
    assert.deepEqual(data.arrivals(f.shop), [])
    assert.deepEqual(f.h.storage.values.discover, prefs)
    assert.deepEqual(fs.readFileSync(f.cache()), bytes)
  }
  check()
  await assert.rejects(f.review({ controller: true }))
  assert.equal(f.requests.length, 0)
  const review = await f.review()
  assert.deepEqual(review.links, [old.url, destination.url, destination.url + '/commit/' + destination.pin])
  assert.equal(review.change.steps[0].reason, 'One has a new home.')
  await assert.rejects(f.accept({ ...review }))
  await assert.rejects(f.accept(review, { acknowledged: false }))
  await assert.rejects(f.accept(review))
  await assert.rejects(f.accept(await f.review(), { confirm: () => false }))
  f.reopen()
  check()
  assert.equal(await f.store.refresh(f.options), false)
  assert.ok(f.item.sourcePending)
  const selected = await f.review()
  await assert.rejects(f.store.acceptSource(f.shop, f.item, {}, f.options))
  const shop = await f.accept(selected)
  assert.equal(f.shop, shop)
  assert.equal(f.item.sourcePending, undefined)
  assert.equal(shopEntry(f.shop, f.item).review[1], destination.pin)
  assert.equal(sourceReview(f.shop, f.store.revision).sources.length, 2)
  assert.equal(f.transfers.length, 0)
  check()
  f.reopen()
  assert.ok(!f.item.sourcePending && !shopSource(f.shop, f.item))
  assert.equal(await f.store.refresh(f.options), false)
  check()
  const data = new Discovery(f.h.home, f.h.storage)
  data.wish(f.shop, f.item)
  assert.equal(data.wishlist.size, 0)
})

test('SHOP-12 controller consent requires effective trust and owner continuity, even with individual approvals', async t => {
  const f = await fixture(t, { trusted: true })
  const trust = new ShopTrust(f.h.storage)
  const pad = { controller: true, acknowledged: false }
  const pending = await f.review(pad)
  trust.save(f.shop, false)
  await assert.rejects(f.accept(pending, pad))
  const permissions = new GalleryPermissions(f.h.storage, () => f.store.revision, publicSlots(f.store.revision).access)
  permissions.enable(f.store.revision)
  await assert.rejects(f.review(pad))
  trust.save(f.shop, true)
  const changed = await f.review(pad)
  permissions.disable(f.store.revision)
  await assert.rejects(f.accept(changed, pad))
  await f.accept(await f.review(pad), pad)
  assert.ok(!f.item.sourcePending && trust.trusted(f.shop))
  const g = await fixture(t, { trusted: true, to: { owner: '99', url: 'https://github.com/other/one' } })
  await assert.rejects(g.review(pad))
  await g.accept(await g.review())
  const restricted = await fixture(t, { trusted: true, fields: '<access type="purchase" url="https://example.org/game"/>' })
  await assert.rejects(restricted.review(pad))
  await restricted.accept(await restricted.review())
  assert.equal(restricted.item.access.type, 'purchase')
  assert.equal(shopEntry(restricted.shop, restricted.item), undefined)
})

test('SHOP-04 independently verify both sources, tags, compatibility, branch history and exact active selection', async t => {
  for (const change of [
    { previous: { owner: '127' } }, { destination: { repository: '458' } }, { destination: { owner: '999' } },
    { destination: { commit: 'f'.repeat(40) } }, { game: game('2', 'example.other') },
    { game: game('2', 'example.one', '<minimumTeleOSVersion>9.0</minimumTeleOSVersion>') },
    { game: game('2', 'example.one', '<updatePolicy>release</updatePolicy>') }
  ]) {
    const f = await fixture(t, change)
    await assert.rejects(f.review())
    assert.ok(f.item.sourcePending)
  }
  const f = await fixture(t)
  const a = await f.review()
  assert.ok(f.requests.every(row => !row.previous))
  f.files.set('cartridge.xml', game('2.1'))
  await assert.rejects(f.accept(a))
  const b = await f.review()
  f.shops.reader = publication({ ...destination, pin: 'a'.repeat(40) }, { commit: 'd'.repeat(40), version: '3' }).reader
  await assert.rejects(f.accept(b))
  const g = await fixture(t, { to: { ...old, path: 'New Game', pin: '2'.repeat(40) } })
  const same = await g.review()
  assert.equal(g.requests.at(-1).previous, old.pin)
  assert.equal(same.destination.subdirectory, 'New Game')
  await g.accept(same)
  const fork = await fixture(t, { to: { ...old, path: 'New Game', pin: '2'.repeat(40) }, destination: { branch: 'fork' } })
  await assert.rejects(fork.review())
})

test('SHOP-04 missing catalog cache can be restored from retained history without resetting decisions', async t => {
  const f = await fixture(t)
  for (const pending of [true, false]) {
    fs.unlinkSync(f.cache())
    f.reopen()
    assert.equal(f.store.shop, undefined)
    assert.ok(f.store.repairable)
    assert.equal(await f.store.refresh(f.options), true)
    assert.equal(!!f.item.sourcePending, pending)
    if (pending) await f.accept(await f.review())
  }
  assert.equal(sourceOffer(f.shop, f.item, f.h.library), undefined)
})

test('SHOP-04 each pending pin must follow the previous pin, including on a merged destination', async t => {
  const f = await fixture(t)
  const middle = '4'.repeat(40), last = '5'.repeat(40)
  for (const [pin, version] of [[middle, '3'], [last, '4']]) {
    f.shops.reader = publication({ ...destination, pin }, { commit: pin, version }).reader
    assert.ok(await f.store.refresh(f.options))
    assert.ok(f.item.sourcePending)
    assert.equal(f.requests.length, 0)
  }
  f.reopen()
  f.shops.reader = publication({ ...destination, pin: last }, { commit: last, version: '4' }).reader
  const checked = []
  const reader = f.options.reader
  let linear = false
  f.options.reader = (spec, signal) => {
    if (spec.previous) {
      checked.push([spec.pin, spec.previous])
      if (spec.pin === middle && spec.previous === destination.pin && !linear) throw new Error('Diverged')
    }
    return reader(spec, signal)
  }
  await assert.rejects(f.review(), /Diverged/)
  assert.deepEqual(checked, [[last, middle], [middle, destination.pin]])
  linear = true
  await f.accept(await f.review())
  assert.ok(!f.item.sourcePending)
})

test('SHOP-04 skipped repositories retain their own pin and branch constraints', async t => {
  const f = await fixture(t, { trusted: true })
  const pin = '4'.repeat(40)
  f.shops.reader = publication({ ...destination, pin }, { commit: pin, version: '3' }).reader
  assert.ok(await f.store.refresh(f.options))
  const last = { url: 'https://github.com/second/final', repository: '461', owner: '124', pin: '5'.repeat(40) }
  const next = publication(last, { commit: '6'.repeat(40), version: '4' })
  const { filename } = require('../src/packages/source-moves.cjs')
  const append = '<move id="example.one" kind="cartridge"><from url="' + destination.url +
    '" owner="123" repository="457"/><to url="' + last.url +
    '" owner="124" repository="461"/></move></sourceMoves>'
  next.files.set(filename, Buffer.from(f.next.files.get(filename).toString().replace('</sourceMoves>', append)))
  f.shops.reader = next.reader
  assert.ok(await f.store.refresh(f.options))
  f.reopen()
  f.shops.reader = next.reader
  const reader = f.options.reader
  let forward = false, tip = pin
  f.options.reader = (spec, signal) => {
    if (spec.source === destination.url) {
      if (spec.previous) {
        assert.equal(spec.previous, destination.pin)
        assert.equal(spec.pin, pin)
        if (!forward) throw new Error('Divergent history in the skipped repository')
      }
      return reader({ ...spec, pin: spec.pin ?? tip }, signal)
    }
    assert.equal(spec.previous, undefined)
    return reader(spec, signal)
  }
  await assert.rejects(f.review({ controller: true }))
  await assert.rejects(f.review(), /Divergent/)
  forward = true
  const stale = await f.review()
  assert.equal(stale.intermediate[0].commit, pin)
  tip = '7'.repeat(40)
  await assert.rejects(f.accept(stale))
  await f.accept(await f.review())
  f.reopen()
  assert.ok(!f.item.sourcePending)
  assert.equal(shopEntry(f.shop, f.item).commit, last.pin)
})
