'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PreviewShelf } = require('../src/console/preview-shelf.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { item: spec, previewSource } = require('./preview-source.cjs')
const { scratch } = require('../tools/scratch.cjs')

function fixtures(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'shelf-'))
  const storage = openStorage(root)
  t.after(() => {
    storage.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const home = { media: new Map() }
  const ids = ['a', 'b', 'c', 'd', 'e']
  const items = Object.fromEntries(ids.map(id => [id, { id, label: 'Listing ' + id }]))
  const shop = { items, shelves: [{ ids }] }
  const bindings = new Map(Object.values(items).map(item => [item,
    { ...spec, cover: { src: item.id + '.png', mode: 'fallback' } }]))
  const open = () => new PreviewShelf(home, storage, (origin, item) => origin === shop && bindings.get(item))
  const api = previewSource()
  const stop = new AbortController()
  const options = { ...api, reader: api.reader, active: () => true, permit: () => true, signal: stop.signal, now: Date.now }
  return { open, shelf: open(), home, options, shop, items, stop }
}

test('SHOP-16 warm only four first-shelf cards and reuse fresh media without extra requests', async t => {
  const { shelf, shop, items, home, options, open } = fixtures(t)
  assert.equal(await shelf.warm(shop, options), 4)
  assert.equal(options.reads.length, 8)
  assert.equal(shelf.display(shop, items.e), items.e)
  assert.equal(shelf.display({ ...shop }, items.a), items.a)
  assert.equal(shelf.display(shop, items.a).label, 'One')
  assert.equal(home.media.size, 1)
  assert.equal(await shelf.warm(shop, options), 0)
  assert.equal(options.reads.length, 8)
  await shelf.refresh(shop, items.a, { ...options, details: true })
  assert.equal(home.media.size, 2)
  const card = shelf.display(shop, items.a)
  assert.equal(card.preview.log, 'New game')
  shelf.clear()
  assert.equal(home.media.size, 0)
  const other = open()
  assert.deepEqual(other.display(shop, items.a), card)
  assert.equal(await other.warm(shop, options), 0)
  assert.equal(options.reads.length, 12)
})

test('SHOP-16 source scope, revoked activity, failure and cancellation bound a pass', async t => {
  const { shelf, shop, items, options, stop } = fixtures(t)
  const { reader, reads } = options
  let calls = 0
  const denied = { ...options, permit: spec => spec.cover.src !== 'a.png' }
  await assert.rejects(shelf.refresh(shop, items.a, denied))
  assert.equal(await shelf.warm(shop, { ...options, active: () => false }), 0)
  assert.equal(reads.length, 0)
  assert.equal(await shelf.warm(shop, { ...denied, reader(spec, signal) {
    if (++calls === 1) throw new Error('Unavailable')
    if (calls === 2) stop.abort()
    return reader(spec, signal)
  } }), 0)
  assert.equal(calls, 2)
  assert.equal(shelf.display(shop, items.b), items.b)
})

test('SHOP-16 failed and successful previews spend the same shared Home budget', async t => {
  const { shelf, shop, options } = fixtures(t)
  const budget = { remaining: 4 }
  let failed = 0
  const missing = { ...options, reader: async () => { failed++; throw new Error('Unavailable') } }
  assert.equal(await shelf.warm(shop, { ...missing, permit: spec =>
    ['a.png', 'b.png'].includes(spec.cover.src) }, budget), 0)
  assert.equal(failed, 2)
  assert.equal(budget.remaining, 2)
  assert.equal(await shelf.warm(shop, options, budget), 2)
  assert.equal(budget.remaining, 0)
  assert.equal(await shelf.warm(shop, options, budget), 0)
})
