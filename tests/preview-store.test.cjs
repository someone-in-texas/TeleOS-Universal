'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PreviewStore } = require('../src/runtime/preview-store.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { previewSource, item } = require('./preview-source.cjs')
const { scratch } = require('../tools/scratch.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'listing-'))
  let storage, store
  function reopen(config = {}) {
    storage?.close()
    storage = openStorage(root)
    store = new PreviewStore({ ...storage, ...config })
  }
  reopen()
  t.after(() => {
    storage.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { get store() { return store }, get storage() { return storage }, reopen,
    files() { return fs.readdirSync(storage.previewFolder()).sort() },
    get current() { return path.join(storage.previewFolder(), storage.values.galleryPreviews.entries[0][1] + '.json') },
    load(config = {}, source = item) {
      return store.load(source, { active: () => true, signal: new AbortController().signal, ...previewSource(), ...config })
    }
  }
}

test('SHOP-16 restoring checked previews offline does not change settings, trust or any installed file', async t => {
  const h = fixture(t)
  assert.equal(h.store.read(item), undefined)
  const shelf = await h.load()
  const first = h.current
  assert.deepEqual(h.store.read(item), shelf)
  const details = await h.load({ details: true })
  assert.ok(!fs.existsSync(first))
  assert.equal(h.files().length, 2)
  const saved = structuredClone(h.storage.values)
  assert.deepEqual(Object.keys(saved).sort(), ['format', 'galleryPreviews'])
  assert.doesNotMatch(JSON.stringify(saved), /github|one|example|Test|png|branch/i)
  h.reopen({ write: assert.fail })
  assert.equal(h.store.blocked, false)
  assert.deepEqual(h.store.read(item), details)
  assert.equal(h.store.read({ ...item, subdirectory: 'Moved' }), undefined)
  assert.deepEqual(h.storage.values, saved)
  assert.equal(h.store.working, false)
})

test('SHOP-16 failed writes, stale consent and an abort leave the last good preview selected', async t => {
  const h = fixture(t)
  const preview = await h.load()
  const files = h.files()
  const saved = structuredClone(h.storage.values)
  let attempts = 0
  await assert.rejects(h.load({ details: true, active: () => ++attempts < 3 }))
  assert.equal(attempts, 3)
  const stop = new AbortController()
  const run = h.load({ details: true, signal: stop.signal })
  assert.ok(h.store.working)
  await assert.rejects(h.load())
  stop.abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(h.store.working, false)
  h.reopen({ write() { throw new Error('Full') } })
  await assert.rejects(h.load({ details: true }), /Full/)
  assert.deepEqual(h.files(), files)
  assert.deepEqual(h.storage.values, saved)
  h.reopen()
  assert.deepEqual(h.store.read(item), preview)
})

test('SHOP-03 unknown files and edited indexes are preserved, including during a transfer', async t => {
  const h = fixture(t)
  await h.load()
  const current = h.current
  const api = previewSource({ recheck() { fs.writeFileSync(current, 'Edited data') } })
  await assert.rejects(h.load({ ...api, details: true }))
  assert.throws(() => h.store.read(item))
  assert.equal(fs.readFileSync(current, 'utf8'), 'Edited data')
  const invalid = h.storage.values.galleryPreviews
  invalid.entries.push(invalid.entries[0])
  h.storage.write()
  h.reopen()
  assert.ok(h.store.blocked)
  const fake = previewSource()
  await assert.rejects(h.load(fake))
  assert.deepEqual(fake.reads, [])
  assert.deepEqual(h.storage.values.galleryPreviews, invalid)
  assert.equal(fs.readFileSync(current, 'utf8'), 'Edited data')
})

test('SHOP-16 a bounded preview index evicts the oldest owned file while preserving unknown files', async t => {
  const h = fixture(t)
  const extra = path.join(h.storage.previewFolder(), 'keep.txt')
  fs.writeFileSync(extra, 'Retain')
  const items = Array.from({ length: 33 }, (_, i) => ({ ...item, cover: { src: 'image-' + i + '.png', mode: 'fallback' } }))
  for (const next of items) await h.load({}, next)
  assert.equal(h.files().length, 34)
  assert.equal(h.store.read(items[0]), undefined)
  assert.ok(h.store.read(items[1]))
  assert.ok(h.store.read(items.at(-1)))
  assert.equal(fs.readFileSync(extra, 'utf8'), 'Retain')
  const oversized = { entries: h.storage.values.galleryPreviews.entries.map(([a, b]) => [a, b, 4 * 1024 ** 2]), format: 1 }
  assert.equal(new PreviewStore({ values: { galleryPreviews: oversized } }).blocked, true)
})
