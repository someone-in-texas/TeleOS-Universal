'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { fixture, destination } = require('./source-move.cjs')
const { game } = require('./public-gallery.cjs')
const { sourceOffer } = require('../src/runtime/source-review.cjs')
const { receipts, follows } = require('../src/updates/receipts.cjs')
const { shopEntry, shopRevision } = require('../src/runtime/shops.cjs')
const { checkRoute } = require('../src/updates/approvals.cjs')
const { previousCopy } = require('../src/runtime/recovery.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')
const { pendingExchange } = require('../src/updates/exchange-journal.cjs')
const { reviewExchange, restoreExchange } = require('../src/runtime/restore-export.cjs')

async function ready(t, config = {}) {
  const f = await fixture(t, { install: true, trusted: true, ...config })
  const { h, installed, id } = f
  const bytes = fs.readFileSync(h.file)
  const progress = path.join(h.storage.gameFolder(id), 'slot-1.json')
  fs.writeFileSync(progress, '{"stage":4}')
  const records = { [id]: { title: 'Example', days: { '2026-01-04': 1234 }, lastPlayed: 100 } }
  h.storage.values.records = structuredClone(records)
  h.storage.write()
  const review = await f.review()
  assert.ok(!review.replacing)
  await f.accept(review)
  await assert.rejects(f.accept(review))
  assert.deepEqual(fs.readFileSync(h.file), bytes)
  assert.equal(f.transfers.length, 0)
  assert.deepEqual(receipts(h.storage).get(id), installed)
  assert.throws(() => checkRoute(shopEntry(f.shop, f.item), { installed, revision: shopRevision(f.shop),
    listing: f.item.entryID }))
  function intact() {
    assert.equal(fs.readFileSync(progress, 'utf8'), '{"stage":4}')
    assert.deepEqual(h.storage.values.records, records)
  }
  Object.assign(f, { intact, bytes, preserved() {
    intact()
    assert.deepEqual(receipts(h.storage).get(id), installed)
    assert.deepEqual(fs.readFileSync(h.file), bytes)
    assert.ok(!pendingExchange(h.storage))
    assert.ok(!f.item.sourcePending)
  } })
  f.reopen()
  f.preserved()
  return f
}

test('UPD-08 listing approval leaves a playable game on its old channel until a second verified decision', async t => {
  const f = await ready(t)
  const { h, installed, id } = f
  assert.equal(h.library.open(id).metadata.version, installed.version)
  assert.ok(sourceOffer(f.shop, f.item, h.library).replacing)
  const pad = { controller: true, acknowledged: false }
  await assert.rejects(f.accept(await f.review(pad), { ...pad, confirm: () => false }))
  f.preserved()
  const review = await f.review(pad)
  assert.ok(review.replacing)
  assert.equal(review.installed.source, installed.source)
  assert.equal(review.destination.source, destination.url)
  const record = await f.accept(review, pad)
  assert.equal(record.version, '2.0')
  assert.equal(record.source, destination.url)
  assert.equal(record.subdirectory, null)
  assert.equal(record.shopKey, installed.shopKey)
  assert.notEqual(record.listing, installed.listing)
  assert.ok(!follows(installed, record))
  assert.deepEqual(receipts(h.storage).get(id), record)
  assert.ok(f.transfers.length > 0)
  f.reopen()
  f.intact()
  assert.equal(h.library.open(id).metadata.version, '2.0')
  assert.equal(sourceOffer(f.shop, f.item, h.library), undefined)
  await verifiedCopy(h.library, record, h.stop.signal)
  checkRoute(shopEntry(f.shop, f.item), { installed: record, revision: f.store.revision, listing: f.item.entryID })
  const previous = previousCopy(h.library, { ...record, previous: installed.version })
  assert.deepEqual(fs.readFileSync(path.join(previous, 'cartridge.xml')), f.bytes)
})

test('SHOP-04 a listing-only review binds to the running copy without requiring an installer or adopting edits', async t => {
  const f = await fixture(t, { install: true })
  const { h, installed } = f
  const asset = path.join(h.target, 'index.html')
  const channels = h.library.channels
  h.library.channels = undefined
  const stale = await f.review()
  fs.appendFileSync(asset, 'edited')
  await assert.rejects(f.accept(stale))
  await f.accept(await f.review())
  assert.equal(sourceOffer(f.shop, f.item, h.library), undefined)
  h.library.channels = channels
  await assert.rejects(f.review())
  assert.equal(f.transfers.length, 0)
  assert.deepEqual(receipts(h.storage).get(f.id), installed)
  assert.match(fs.readFileSync(asset, 'utf8'), /edited$/)
})

test('UPD-08 unrelated shops, receipt substitutions and edited installations never change channel', async t => {
  const other = await ready(t, { unrelated: true })
  assert.equal(sourceOffer(other.shop, other.item, other.h.library), undefined)
  await assert.rejects(other.review())
  other.preserved()
  const f = await ready(t)
  const review = await f.review()
  fs.appendFileSync(path.join(f.h.target, 'index.html'), 'edit')
  await assert.rejects(f.accept(review))
  await assert.rejects(f.review())
  assert.equal(f.transfers.length, 0)
  f.preserved()
  const g = await ready(t)
  const request = await g.review()
  g.h.storage.values.shopReceipts.entries = []
  await assert.rejects(g.accept(request))
  assert.equal(g.transfers.length, 0)
  for (const version of ['1.0', '0.9']) {
    const lower = await ready(t, { game: game(version) })
    await assert.rejects(lower.review())
    lower.preserved()
  }
})

for (const step of ['journal', 'receipt', 'response']) {
  test('UPD-01 a lost ' + step + ' during a source switch preserves both copies and the original receipt', async t => {
    const f = await ready(t)
    const { h, id } = f
    const review = await f.review()
    let count = 0
    const { exchange } = h.channels
    if (step === 'response') {
      h.channels.exchange = (...args) => {
        if (!count++) exchange(...args)
        throw new Error('Lost response')
      }
    } else {
      h.library.storage = { ...h.storage, write() {
        if (++count === (step === 'journal' ? 1 : 2)) throw new Error('Disk full')
        h.storage.write()
      } }
    }
    await assert.rejects(f.accept(review))
    assert.ok(count > 0)
    h.channels.exchange = exchange
    f.reopen()
    if (step === 'response') {
      assert.equal(pendingExchange(h.storage).id, id)
      const state = reviewExchange(h.library, h.profiles)
      assert.equal(state.moved, true)
      assert.ok(restoreExchange(state, h.library, h.profiles, () => true))
      f.reopen()
    }
    f.preserved()
    assert.equal(h.library.open(id).metadata.version, f.installed.version)
  })
}
