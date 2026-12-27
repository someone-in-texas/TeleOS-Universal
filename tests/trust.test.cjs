'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { presentShop, gallerySeed } = require('../src/runtime/shops.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const pin = require('../reference/gallery-v1.json')
const baseline = require('../reference/mac/gallery.json')
const { edition, seed } = require('../src/packages/gallery.cjs')
const profile = require('../vendor/contract/profiles/official.json')

test('SHOP-11 Gallery proof names the same catalog and theme as the locked production contract', () => {
  const shop = profile.resources.find(item => item.kind === 'shop' && item.id === pin.id)
  assert.equal(baseline.version, shop.version)
  assert.equal(baseline.manifest, shop.files['TeleOS-Shop.xml'])
  const xml = fs.readFileSync(path.resolve(__dirname, '../reference/gallery-v1/TeleOS-Shop.xml'))
  assert.equal(pin.manifest, createHash('sha256').update(xml).digest('hex'))
  assert.ok(xml.toString().includes('<version>' + pin.version + '</version>'))
  assert.deepEqual(seed, pin)
  const record = { ...baseline, policy: 'version' }
  assert.equal(edition(record), 'previous')
  assert.equal(edition({ ...pin, policy: 'version' }), 'included')
  for (const key of ['manifest', 'version', 'commit']) {
    assert.throws(() => edition({ ...record, [key]: pin[key] }))
    assert.throws(() => edition({ ...pin, policy: 'version', [key]: baseline[key] }))
  }
  for (const key of ['logo', 'background', 'music']) assert.ok(Object.values(shop.files).includes(pin[key]))
  assert.match(pin.commit, /^[a-f0-9]{40}$/)
  assert.equal(pin.branch, 'main')
})

test('SHOP-11 copied public labels, logos, identities or XML IDs never grant trust', () => {
  const fixture = path.resolve(__dirname, '../vendor/contract/fixtures')
  const source = { get(name) {
    const data = fs.readFileSync(path.join(fixture, name))
    if (name !== 'TeleOS-Shop.xml') return data
    return Buffer.from(data.toString().replace('example.signal-shop', pin.id).replace('1.0.0', pin.version)
      .replace('Signal Shop', 'TeleOS Game Gallery').replace('TeleOS Examples', 'TeleOS'))
  } }
  const access = new ShopTrust({ values: {}, write: assert.fail })
  assert.throws(() => presentShop(source, new Map()), /Unexpected Game Gallery/)
  const added = presentShop(source, new Map(), 'manual')
  for (const shop of [added, { ...added, ...pin, channel: 'included', verified: true, trusted: true }, {}, pin]) {
    assert.equal(gallerySeed(shop), undefined)
    assert.equal(access.trusted(shop), false)
    assert.throws(() => access.save(shop, true))
  }
})

test('SHOP-11 damaged preference data cannot silently recover a default or replace a saved choice', () => {
  const key = createHash('sha256').update('example').digest('hex')
  const pair = [key, 'trusted']
  for (const value of [null, { version: 2, entries: [] },
    ...[[pair, pair], [['item', 'trusted']], [[key, true]], Array(129).fill(pair), {}].map(entries => ({ version: 1, entries }))]) {
    const storage = { values: { shopTrust: value }, write: assert.fail }
    const access = new ShopTrust(storage)
    assert.equal(access.readOnly, true)
    assert.throws(() => access.save({}, false))
    assert.equal(storage.values.shopTrust, value)
  }
})

test('SHOP-11 only an explicit choice covers an independent shop using the included Gallery ID', async () => {
  const { opened, market, address } = require('./storefront.cjs')
  const { shopRevision, publicView, shopEntry, galleryEntry, reviewedGallery, reviewedShop } =
    require('../src/runtime/shops.cjs')
  const { publicSlots, resetPublic, GalleryPermissions } = require('../src/runtime/shop-permissions.cjs')
  const xml = market({ transform: value => value.replace('example.market', pin.id) })
  const one = await opened({ xml })
  const two = await opened({ xml, origin: { source: address + '-copy', repository: '999' } })
  const first = publicView(one, one.cache.bytes).shop
  const second = publicView(two, two.cache.bytes).shop
  assert.equal(first.id, pin.id)
  assert.notEqual(first.key, second.key)
  const item = first.items['example.one']
  assert.equal(gallerySeed(first), undefined)
  assert.equal(galleryEntry(first, item), undefined)
  assert.throws(() => reviewedGallery(first, item))
  assert.equal(shopEntry(first, item).expectedID, item.id)
  assert.equal(shopEntry(first, { ...item }), undefined)
  assert.equal(shopEntry(second, item), undefined)
  assert.throws(() => reviewedShop(first, { ...item }))
  const record = reviewedShop(first, item)
  assert.deepEqual(record.bytes, xml)
  record.bytes.fill(0)
  assert.deepEqual(reviewedShop(first, item).bytes, xml)
  assert.equal(shopRevision({ ...first }), undefined)
  const storage = { values: {}, approvalScope: 'f'.repeat(64), write() {}, checkCurrent() {} }
  const access = new ShopTrust(storage)
  assert.equal(access.trusted(first), false)
  access.save(first, true)
  assert.equal(access.trusted(first), true)
  assert.equal(access.trusted({ ...first }), false)
  assert.equal(access.trusted(second), false)
  assert.equal(new ShopTrust({ ...storage, approvalScope: '3'.repeat(64) }).trusted(first), false)
  const revision = shopRevision(first), slots = publicSlots(revision)
  const approvals = new GalleryPermissions(storage, () => revision, slots.access)
  approvals.enable(revision)
  assert.equal(approvals.status(revision).enabled, true)
  assert.equal(storage.values.galleryPermissions, undefined)
  storage.values[slots.checks] = { optedIn: true }
  const undo = resetPublic(storage, revision)
  assert.deepEqual(storage.values, {})
  assert.equal(access.trusted(first), false)
  assert.equal(approvals.status(revision).enabled, false)
  undo()
  assert.equal(access.trusted(first), true)
  assert.equal(approvals.status(revision).enabled, true)
  storage.write = () => { throw new Error('Read only') }
  assert.throws(() => access.save(first, false))
  assert.equal(access.trusted(first), true)
  storage.values[slots.trust].extra = true
  assert.equal(access.trusted(first), false)
  assert.equal(access.blocked(first), true)
})

test('SHOP-12 shop access gates and incomplete pins have no installable projection', async () => {
  const { opened, market } = require('./storefront.cjs')
  const { publicView, shopEntry, reviewedShop } = require('../src/runtime/shops.cjs')
  for (const xml of [market({ fields: '<access type="purchase" url="https://example.org/buy"/>' }),
    market({ transform: data => data.replace(/<identity [^>]+>/, '') }),
    market({ transform: data => data.replace(/<subdirectory>.+<\/commit>/, '') })]) {
    const result = await opened({ xml })
    const { shop } = publicView(result, result.cache.bytes)
    const item = shop.items['example.one']
    assert.ok(item)
    assert.equal(shopEntry(shop, item), undefined)
    assert.throws(() => reviewedShop(shop, item))
  }
})
