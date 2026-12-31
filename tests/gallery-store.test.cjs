'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { GalleryStore } = require('../src/runtime/gallery-store.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { encodeGallery, refreshGallery } = require('../src/updates/gallery.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { previous, commit, revised, pin, xml, image, publicFiles } = require('./public-gallery.cjs')

function setup(t) {
  const folder = fs.mkdtempSync(path.join(scratch().temp, 'gallery-'))
  let storage, store
  const views = []
  function open(config = {}) {
    storage = openStorage(folder)
    const files = { get(name) {
      return fs.readFileSync(path.join(__dirname, '../reference/mac/bundle/Shops/Game Gallery', name))
    } }
    store = new GalleryStore({ ...storage, ...config }, { ...previous, files, shop: 'included' }, (from, next) => {
      const shop = next?.revision.version
      return { shop, publish() { views.push([from, shop]) } }
    })
  }
  open()
  t.after(() => {
    storage.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return {
    views, get storage() { return storage }, get store() { return store },
    reopen(config) { storage.close(); open(config) },
    run(api = publicFiles(), overrides = {}) {
      return store.refresh({ ...api, active: () => true, now: () => 7500,
        signal: new AbortController().signal, ...overrides })
    }
  }
}

test('SHOP-04 a saved replacement reopens offline, unchanged refresh only updates check time', async t => {
  const h = setup(t)
  assert.equal(h.store.checked, 0)
  assert.equal(await h.run(), true)
  assert.equal(h.store.shop, '1.3.0')
  assert.equal(h.store.checked, 7500)
  assert.deepEqual(h.views, [['included', '1.3.0']])
  const folder = h.storage.galleryFolder()
  const { cache } = h.storage.values.galleryCatalog
  assert.match(cache, /^[a-f0-9]{64}$/)
  assert.deepEqual(fs.readdirSync(folder).sort(), [cache + '.json', 'owner'])
  h.reopen()
  assert.equal(h.store.shop, '1.3.0')
  assert.equal(await h.run(publicFiles({ commit }), { now: () => 9000 }), false)
  assert.equal(h.store.checked, 9000)
  assert.equal(h.storage.values.galleryCatalog.cache, cache)
  assert.equal(h.views.length, 2)
  await h.run(publicFiles({ commit: revised, xml: xml('1.4.0', pin), image: image(5) }))
  assert.deepEqual(h.views.at(-1), ['1.3.0', '1.4.0'])
  assert.deepEqual(fs.readdirSync(folder).sort(), [h.storage.values.galleryCatalog.cache + '.json', 'owner'])
  h.reopen()
  assert.equal(h.store.shop, '1.4.0')
})

test('SHOP-04 canceled or failed refresh never changes the current shop or a previous cache', async t => {
  const h = setup(t)
  await h.run()
  const saved = structuredClone(h.storage.values)
  const folder = h.storage.galleryFolder()
  const files = fs.readdirSync(folder)
  const update = () => publicFiles({ commit: revised, xml: xml('1.4.0') })
  let count = 0
  await assert.rejects(h.run(update(), { active: () => ++count < 3 }))
  assert.equal(count, 3)
  const running = h.run(publicFiles({ commit: revised, fail: 'shop', xml: xml('1.4.0') }))
  await assert.rejects(h.run())
  await assert.rejects(running)
  assert.equal(h.store.working, false)
  h.reopen({ write() { throw new Error('Full volume') } })
  await assert.rejects(h.run(update()), /Full volume/)
  assert.deepEqual(h.storage.values, saved)
  assert.deepEqual(fs.readdirSync(folder), files)
  assert.equal(h.store.shop, '1.3.0')
  h.reopen()
  assert.deepEqual(h.storage.values, saved)
  assert.equal(h.store.shop, '1.3.0')
})

test('SHOP-04 conflicting content-addressed output and damaged active caches stay intact', async t => {
  const h = setup(t)
  const { digest } = encodeGallery(await refreshGallery(previous, publicFiles()))
  const folder = h.storage.galleryFolder()
  const file = path.join(folder, digest + '.json')
  fs.writeFileSync(file, 'unrelated')
  await assert.rejects(h.run())
  assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated')
  assert.equal(h.store.shop, 'included')
  assert.equal(h.storage.values.galleryCatalog, undefined)
  fs.unlinkSync(file)
  await h.run()
  fs.writeFileSync(file, 'bad cache')
  const api = publicFiles()
  await assert.rejects(h.run(api))
  h.reopen()
  assert.equal(h.store.blocked, true)
  assert.equal(h.store.shop, undefined)
  await assert.rejects(h.run(api))
  assert.equal(api.requests.length, 0)
  assert.equal(fs.readFileSync(file, 'utf8'), 'bad cache')
  assert.equal(h.storage.values.galleryCatalog.cache, digest)
})

test('SHOP-04 recover only an exact prior release without discarding an unknown review', async t => {
  const h = setup(t)
  const legacy = { ...previous.revision, version: '1.1.0', commit: '68b0440d763733f66d3e31f004d6ea4168243fb9',
    artwork: '6a9ab5ecf23afb8d58f54850e51cd5bf07cc24bfa81d5661c261d082fdce403b',
    manifest: '85b35475c021d7ad96bdcddb387c5af02f51aa1ac8dff93d5c31a6c077f58ef1' }
  h.storage.values.galleryCatalog = { format: 1, checked: 100, revision: legacy }
  h.storage.write()
  h.reopen()
  assert.equal(h.store.blocked, false)
  assert.equal(h.store.checked, 0)
  assert.equal(h.store.shop, '1.1.0')
  const api = publicFiles({ commit: legacy.commit })
  assert.equal(await h.run(api), false)
  assert.equal(api.requests[0].previous, legacy.commit)
  assert.deepEqual(h.storage.values.galleryCatalog.revision, legacy)
  assert.ok(h.storage.values.galleryCatalog.evidence.history.length)
  const unknown = { ...legacy, version: '1.0.0' }
  h.storage.values.galleryCatalog.revision = unknown
  h.storage.write()
  h.reopen()
  assert.equal(h.store.blocked, true)
  await assert.rejects(h.run())
  assert.deepEqual(h.storage.values.galleryCatalog.revision, unknown)
})

test('SHOP-12 source verification accepts unchanged content but cannot refresh or contact changed pins', async t => {
  const h = setup(t)
  await h.run()
  const prior = structuredClone(h.storage.values)
  const verify = api => h.store.verify(h.store.shop, { ...api, active: () => true, signal: new AbortController().signal })
  await verify(publicFiles({ commit }))
  await verify(publicFiles({ commit: revised }))
  const update = publicFiles({ commit: revised, xml: xml('1.4.0', revised) })
  await assert.rejects(verify(update))
  assert.equal(update.requests.length, 1)
  await assert.rejects(verify(publicFiles({ commit: revised, image: image(41) })))
  await assert.rejects(verify(publicFiles({ fail: 'shop' })))
  assert.deepEqual(h.storage.values, prior)
  assert.ok(!h.store.working)
})

test('SHOP-12 a new catalog retires individual approvals atomically while preserving the opt-in', async t => {
  const { catalogKey, shopKey } = require('../src/updates/approvals.cjs')
  const h = setup(t)
  await h.run()
  const { revision } = h.storage.values.galleryCatalog
  const grants = { format: 1, scope: h.storage.approvalScope, catalog: catalogKey(revision),
    access: { version: 1, entries: [[shopKey(revision), [['a'.repeat(64), 'b'.repeat(64)]]]] } }
  h.storage.values.galleryPermissions = grants
  h.storage.write()
  await h.run(publicFiles({ commit: revised }))
  assert.deepEqual(h.storage.values.galleryPermissions, grants)
  const update = () => publicFiles({ commit: revised, xml: xml('1.4.0') })
  h.reopen({ write() { throw new Error('Full volume') } })
  await assert.rejects(h.run(update()))
  assert.deepEqual(h.storage.values.galleryPermissions, grants)
  h.reopen()
  await h.run(update())
  h.reopen()
  assert.deepEqual(h.storage.values.galleryPermissions, {
    ...grants, catalog: catalogKey(h.storage.values.galleryCatalog.revision),
    access: { version: 1, entries: [[shopKey(revision), []]] }
  })
})
