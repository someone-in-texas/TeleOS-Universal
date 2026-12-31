'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { exported } = require('./activate.cjs')
const { access } = require('./source-move.cjs')
const { previous, game, manifest } = require('./public-gallery.cjs')
const { seed, previousXML, artwork, reconcile } = require('../src/packages/gallery.cjs')
const { readShop } = require('../src/packages/shop.cjs')
const { catalog } = require('../src/packages/catalog.cjs')
const { filename } = require('../src/packages/source-moves.cjs')
const { shopPaths, encodeGallery, previousGallery, restoreEarlierReader } = require('../src/updates/gallery.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { galleryStore, presentShop, shopEntry, shopSource } = require('../src/runtime/shops.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const { sourceReview } = require('../src/updates/catalog-schedule.cjs')
const { prepareSource, acceptSource } = require('../src/runtime/source-review.cjs')
const { gallery } = require('../vendor/contract/fixtures/source-moves.json')

const bytes = name => fs.readFileSync(path.join(__dirname, '..', name))
const bundled = name => bytes(name.startsWith('assets/') ? 'reference/mac/bundle/Shops/Game Gallery/' + name :
  'reference/gallery-v1/' + name)
const id = gallery.previous.listing.id
const hash = value => createHash('sha256').update(value).digest('hex')
const options = { active: () => true, signal: new AbortController().signal, controller: true, confirm: () => true }
function files(xml, moves) {
  const contents = new Map([[manifest, xml]])
  for (const name of shopPaths(catalog(xml)).keys()) contents.set(name, bundled(name))
  if (moves) contents.set(filename, moves)
  return contents
}
const current = files(bundled(manifest), bundled(filename))
const conflict = files(previousXML(gallery.conflict))

function github() {
  const requests = [], games = catalog(current.get(manifest)).entries
  const reader = async spec => {
    requests.push(spec)
    const { owner, repository, source } = spec
    const revision = { source, owner, repository, branch: 'main', commit: spec.pin }
    if (spec.kind === 'shop') {
      const old = reader.conflict
      return access(old ? conflict : current, { ...revision, commit: old ? gallery.conflict.commit : reader.tip ?? seed.commit })
    }
    const earlier = spec.pin === gallery.previous.listing.commit
    const item = earlier ? null : games.find(entry => entry.commit === spec.pin)
    const real = earlier || item.expectedID === id
    const prefix = earlier ? gallery.previous.listing.subdirectory + '/' : ''
    const xml = real ? bytes('tests/fixtures/source-moves/' + (earlier ? 'previous' : 'destination') + '.xml') :
      game('5.0', item.expectedID)
    const pkg = new Map([[prefix + 'cartridge.xml', xml]])
    if (real) {
      for (const name of ['site/index.html', 'site/flight-log.html', 'cover.jpg']) pkg.set(prefix + name, Buffer.from('Fixture'))
      if (!earlier) pkg.set('site/validators/pilot-v1.json', bytes('vendor/contract/saves/v1/fixtures/pilot-v1.json'))
    } else pkg.set('index.html', Buffer.from('Fixture'))
    return access(pkg, revision)
  }
  return { reader, requests }
}

async function setup(t, kind) {
  const h = await exported(t)
  const revision = previous.revision
  const old = previousGallery(revision, current)
  const { branch, commit, manifest: digest } = gallery.previous.review
  const history = old.history.map(row => row[2] === id ? [...row, [branch, commit, digest, null]] : row)
  const data = encodeGallery({ ...old, history })
  if (kind !== 'fresh') {
    const saved = { format: 1, revision, checked: 500 }
    if (kind === 'reviewed' || kind === 'missing') saved.cache = data.digest
    if (kind === 'reviewed') fs.writeFileSync(path.join(h.storage.galleryFolder(), data.digest + '.json'), data.bytes)
    h.storage.values.galleryCatalog = saved
    h.storage.write()
  }
  let shops, store
  async function open() {
    shops?.close()
    h.reopen()
    h.home.shops = [presentShop(current, h.home.media)]
    shops = new LocalShops(h.home, h.storage)
    await shops.open()
    store = galleryStore(shops, h.storage)
    assert.ok(!store.blocked && store.shop)
  }
  await open()
  const { reader, requests } = github()
  const opts = () => ({ ...options, reader, store, library: h.library, permit: sourceReview(store.shop).permit })
  return { h, open, reader, requests, get store() { return store }, get item() { return store.shop.items[id] },
    refresh: () => store.refresh(opts()),
    review: patch => prepareSource(store.shop, store.shop.items[id], { ...opts(), ...patch }),
    accept: (review, patch) => acceptSource(review, { ...opts(), ...patch }) }
}

test('SHOP-04 all archived XML hashes resolve to their original pins, including repeated versions', () => {
  const { moves, ...base } = seed
  for (const { version, commit, digest: manifest, xml } of require('../reference/gallery-history-v1.json').catalogs) {
    assert.equal(hash(xml), manifest)
    const revision = { ...base, policy: 'version', version, commit, manifest }
    const shop = readShop({ get: name => name === 'TeleOS-Shop.xml' ? Buffer.from(xml) : bundled(name) },
      { omitTheme: version === '1.0.0' })
    const old = previousGallery({ ...revision, ...artwork(shop) }, current)
    assert.deepEqual(old.history.map(row => row[3]), shop.entries.map(item => item.commit))
  }
  assert.equal(hash(current.get(filename)), moves)
  assert.equal(current.get(filename).toString(), gallery.companion)
})

function earlier() {
  const files = new Map(current)
  files.delete(filename)
  const { moves, ...base } = seed
  const revision = { ...base, policy: 'version' }
  const { history } = reconcile(readShop(files))
  const cache = encodeGallery({ revision, history, files })
  const saved = { format: 1, revision, checked: 500, cache: cache.digest }
  return { files, history, saved, cache }
}

for (const present of [true, false]) {
  test('SHOP-04 an earlier reader already accepted the destination, cache present = ' + present, async t => {
    const f = await setup(t, 'fresh')
    const { saved, history, cache } = earlier()
    const h = f.h.storage
    if (present) fs.writeFileSync(path.join(h.galleryFolder(), cache.digest + '.json'), cache.bytes)
    h.values.galleryCatalog = saved
    h.write()
    await f.open()
    assert.deepEqual(f.h.storage.values.galleryCatalog, saved)
    assert.equal(f.store.revision.moves, seed.moves)
    assert.ok(!f.item.sourcePending)
    assert.equal(f.requests.length, 0)
    assert.equal(await f.refresh(), false)
    const written = f.h.storage.values.galleryCatalog
    assert.equal(written.cache, undefined)
    assert.deepEqual(written.evidence.history, history)
    assert.ok(written.evidence.sources)
    await f.open()
    assert.ok(!f.item.sourcePending)
    assert.equal(f.item.commit, gallery.conflict.listing.commit)
  })
}

test('SHOP-04 an earlier reader cannot supply a different endpoint, receipt, image or pin', () => {
  const { saved, cache, files, history } = earlier()
  for (const revision of [{ commit: gallery.previous.commit }, { repository: '20' },
    { version: '1.0.0' }, { artwork: '0'.repeat(64) }, { moves: seed.moves }]) {
    assert.throws(() => restoreEarlierReader({ ...saved, revision: { ...saved.revision, ...revision } }, cache.bytes, current))
  }
  assert.throws(() => restoreEarlierReader({ ...saved, evidence: {} }, cache.bytes, current))
  assert.throws(() => restoreEarlierReader(saved, Buffer.from('changed'), current))
  for (const rows of [history.slice(1), history.map(row => row[2] === id ?
    [...row.slice(0, 3), gallery.previous.listing.commit, ...row.slice(4)] : row)]) {
    const { digest, bytes } = encodeGallery({ revision: saved.revision, history: rows, files })
    assert.throws(() => restoreEarlierReader({ ...saved, cache: digest }, bytes, current))
  }
})

test('SHOP-04 a later documentation tip proves ancestry and keeps the move pending at the checked seed', async t => {
  const f = await setup(t, 'reviewed')
  f.reader.tip = 'b'.repeat(40)
  assert.ok(await f.refresh())
  assert.equal(f.store.revision.commit, seed.commit)
  assert.ok(f.item.sourcePending)
  assert.deepEqual(f.requests.filter(row => row.kind === 'shop').map(row => row.previous),
    [gallery.previous.commit, seed.commit])
  await f.open()
  assert.ok(f.item.sourcePending)
})

for (const kind of ['reviewed', 'missing', 'bundled']) {
  test('SHOP-04 actual 1.2.0 → undeclared 1.2.7 → reviewed 1.2.8 with ' + kind + ' history', async t => {
    const f = await setup(t, kind)
    assert.equal(f.store.revision.version, gallery.previous.version)
    assert.equal(f.item.repository, gallery.previous.listing.url)
    assert.equal(f.item.commit, gallery.previous.review.commit)
    assert.equal(f.item.subdirectory, gallery.previous.listing.subdirectory)
    assert.equal(f.item.identity.repository, gallery.previous.listing.repository)
    const before = structuredClone(f.h.storage.values)
    f.reader.conflict = true
    await assert.rejects(f.refresh(), /changed sources/)
    assert.deepEqual(f.h.storage.values, before)
    assert.equal(f.requests.length, 1)
    f.reader.conflict = false
    assert.ok(await f.refresh())
    assert.equal(f.store.revision.version, seed.version)
    assert.equal(f.store.shop.shelves.filter(s => s.ids.includes(id)).length, 2)
    assert.equal(Object.values(f.store.shop.items).filter(item => item.sourcePending).length, 1)
    assert.equal(f.requests.filter(row => row.kind === 'game').length, 4)
    assert.ok(!f.requests.some(row => row.source === gallery.conflict.listing.url))
    assert.equal(shopEntry(f.store.shop, f.item), undefined)
    const pending = shopSource(f.store.shop, f.item)
    assert.equal(pending.change.previous[3], gallery.previous.review.commit)
    if (kind === 'reviewed') assert.equal(pending.change.previous[7][2], gallery.previous.review.manifest)
    for (const item of Object.values(f.store.shop.items)) {
      if (item.id !== id) assert.ok(shopEntry(f.store.shop, item))
    }
    const cache = path.join(f.h.storage.galleryFolder(), f.h.storage.values.galleryCatalog.cache + '.json')
    if (kind === 'missing') fs.unlinkSync(cache)
    await f.open()
    assert.ok(f.item.sourcePending)
    const review = await f.review()
    assert.ok(review.trusted && review.change.sameOwner)
    assert.equal(review.previous.version, gallery.previous.review.version)
    assert.equal(review.previous.digest, gallery.previous.review.manifest)
    assert.equal(review.destination.version, gallery.conflict.review.version)
    assert.equal(review.destination.digest, gallery.conflict.review.manifest)
    assert.equal(review.portable.schema, 1)
    assert.equal(review.portable.slots, 6)
    await assert.rejects(f.accept(review, { confirm: () => false }))
    await f.open()
    assert.ok(f.item.sourcePending)
    await f.accept(await f.review())
    await f.open()
    assert.ok(!f.item.sourcePending)
    assert.equal(shopEntry(f.store.shop, f.item).review[2], gallery.conflict.review.manifest)
    assert.equal(await f.refresh(), false)
    assert.ok(!f.item.sourcePending)
    assert.equal(f.h.storage.values.shopReceipts, undefined)
    assert.ok(!f.requests.some(row => row.repository === gallery.conflict.listing.repository && row.previous))
  })
}

test('SHOP-12 fresh Gallery requires no source approval, explicit revocation overrides verified default', async t => {
  const fresh = await setup(t, 'fresh')
  assert.equal(shopEntry(fresh.store.shop, fresh.item).commit, gallery.conflict.listing.commit)
  assert.ok(!fresh.item.sourcePending && !fresh.requests.length)
  const f = await setup(t, 'reviewed')
  await f.refresh()
  const review = await f.review()
  new ShopTrust(f.h.storage).save(f.store.shop, false)
  await assert.rejects(f.accept(review))
  await f.open()
  await assert.rejects(f.review())
  const desktop = { controller: false, acknowledged: true }
  await f.accept(await f.review(desktop), desktop)
  await f.open()
  assert.ok(!new ShopTrust(f.h.storage).trusted(f.store.shop))
  assert.ok(!f.item.sourcePending)
})
