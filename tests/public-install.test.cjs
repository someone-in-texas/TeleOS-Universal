'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const test = require('node:test')
const { exported } = require('./activate.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { receipts, receiptKey } = require('../src/updates/receipts.cjs')
const { reviewPin } = require('../src/updates/approvals.cjs')
const { unused } = require('../src/runtime/library.cjs')
const { inventory } = require('../src/updates/inventory.cjs')

for (const controller of [false, true]) {
  const kind = controller ? 'controller' : 'game'
  test('SHOP-12/UPD-08 keep a verified ' + kind + ' under the shop source, including after reopening', async t => {
    const h = await exported(t, controller)
    const { release } = h.event
    let step = 0
    const receipt = await h.install({
      verify: async () => {
        assert.equal(h.channels.read(h.target), 'pinned')
        assert.equal(step++, 0)
        assert.ok(!fs.existsSync(h.file))
        return true
      },
      confirm: review => {
        assert.equal(step++, 1)
        assert.ok(!fs.existsSync(h.file))
        assert.equal(review.fingerprint, reviewPin(h.event).fingerprint)
        return true
      }
    })
    assert.equal(step, 2)
    assert.deepEqual(fs.readFileSync(h.file), h.api.bytes)
    assert.equal(receipt.xmlOnly, controller)
    assert.equal(receipt.id, release.id)
    assert.equal(receipt.source, release.source)
    assert.notEqual(receipt.source, release.upstream)
    assert.equal(receipt.commit, release.commit)
    assert.equal(receipt.subdirectory, 'Game')
    assert.ok(!unused(h.storage, h.home, receipt.id))
    assert.deepEqual(receipts(h.storage).get(receipt.id), receipt)
    assert.ok(!JSON.stringify(receipt).includes(h.base))
    h.reopen()
    assert.deepEqual(receipts(h.storage).get(receipt.id), receipt)
    assert.deepEqual(inventory(h.library).items, [])
    if (controller) {
      assert.deepEqual(fs.readdirSync(h.target), ['Controller.xml'])
      assert.equal(h.home.profiles[0].manifest, receipt.content)
    } else {
      assert.equal(tree(h.target).digest, receipt.content)
      assert.equal(h.library.copies.records().get(receipt.id).pin, receiptKey(receipt))
      assert.equal(h.library.open(receipt.id).metadata.id, receipt.id)
      assert.equal(fs.readFileSync(path.join(h.target, 'NOTICE'), 'utf8'), 'Notice')
      assert.ok(!fs.existsSync(path.join(h.target, '.hidden')))
    }
    const again = await h.request()
    await assert.rejects(h.install({}, again.download, again.event))
    const values = h.storage.values
    delete values.shopReceipts
    h.storage.write()
    assert.throws(() => inventory(h.library))
    delete values.shopReceiptsInitialized
    h.storage.write()
    assert.deepEqual(inventory(h.library).items, [])
    if (!controller) assert.equal(h.library.open(receipt.id).metadata.id, receipt.id)
  })

  test('SHOP-12 cancellation or a changed ' + kind + ' cannot publish files or save a grant', async t => {
    for (const failure of ['unsupported', 'lost', 'changed', 'cancel', 'decline', 'withdraw', 'edited',
      'alias', 'settings', 'storage', 'replay']) {
      const h = await exported(t, controller)
      const options = {}
      if (failure === 'unsupported') h.channels.mark = () => { throw new Error('No attributes') }
      if (failure === 'lost') h.channels.read = () => 'direct'
      if (failure === 'changed') h.download.files.values().next().value[0] ^= 1
      if (failure === 'cancel') options.verify = async () => { h.stop.abort(); return true }
      if (failure === 'decline') options.confirm = () => false
      if (failure === 'withdraw') options.verify = async () => false
      if (failure === 'edited') options.verify = async () => {
        fs.writeFileSync(path.join(h.target, 'extra.txt'), 'keep')
        return true
      }
      if (failure === 'alias') fs.mkdirSync(path.join(h.root, path.basename(h.target).toUpperCase()))
      if (failure === 'settings') options.verify = async () => {
        fs.writeFileSync(path.join(h.base, 'console-v1', 'state.json'), 'External changes')
        return true
      }
      if (failure === 'storage') h.library.storage = { ...h.storage, write() { throw new Error('Full') } }
      if (failure === 'replay') h.event.release = { ...h.event.release }
      await assert.rejects(h.install(options), undefined, failure)
      await assert.rejects(h.install())
      assert.ok(!fs.existsSync(h.file), failure)
      assert.equal(receipts(h.storage).size, 0, failure)
      assert.equal(h.library.copies.records().size, 0, failure)
      if (failure === 'edited') assert.equal(fs.readFileSync(path.join(h.target, 'extra.txt'), 'utf8'), 'keep')
      else if (failure !== 'alias') assert.deepEqual(fs.readdirSync(h.root), ['owner'], failure)
    }
  })
}

test('UPD-08 roll back both ledgers on a publication conflict while preserving the late file', async t => {
  for (const controller of [false, true]) {
    const h = await exported(t, controller)
    const before = structuredClone(h.storage.values)
    let reserved = false
    h.library.storage = {
      ...h.storage,
      write() {
        h.storage.write()
        if (reserved) return
        reserved = true
        assert.ok(receipts(h.storage).has(h.event.release.id))
        assert.equal(h.library.copies.records().has(h.event.release.id), !controller)
        fs.writeFileSync(h.file, 'A different file', { flag: 'wx' })
      }
    }
    await assert.rejects(h.install())
    assert.ok(reserved)
    assert.equal(fs.readFileSync(h.file, 'utf8'), 'A different file')
    assert.deepEqual(h.storage.values, before)
    h.reopen()
    assert.deepEqual(h.storage.values, before)
    assert.deepEqual(fs.readdirSync(h.target), [path.basename(h.file)])
  }
})

test('UPD-08 mismatched, missing and malformed receipts never select the direct channel', async t => {
  const h = await exported(t)
  const { createHash } = require('node:crypto')
  const receipt = await h.install()
  h.reopen()
  h.channels.read = () => 'direct'
  assert.deepEqual(inventory(h.library).items, [])
  const data = h.storage.values.shopReceipts
  const damaged = structuredClone(data)
  damaged.entries[0].policy = 'release'
  h.storage.values.shopReceipts = damaged
  assert.throws(() => receipts(h.storage))
  for (const change of [{ folder: '../Private' }, { digest: null }, { xmlOnly: true }, { owner: '0' },
    { tag: 'moved' }, { policy: 'release' }, { subdirectory: 'A/../B' }, { payload: 'incomplete' },
    { version: 'new' }, { catalog: 'c' }, { source: 'file:///invalid' }, { extra: true }]) {
    const entries = [{ ...receipt, ...change }]
    const checksum = createHash('sha256').update(JSON.stringify(entries)).digest('hex')
    h.storage.values.shopReceipts = { ...data, entries, checksum }
    assert.throws(() => inventory(h.library))
  }
})
