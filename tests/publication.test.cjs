'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { exported } = require('./activate.cjs')
const { pendingExchange, requireIdle, registrationKey } = require('../src/updates/exchange-journal.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { reviewExchange } = require('../src/runtime/restore-export.cjs')
const { reviewPublication, finishPublication } = require('../src/runtime/resume-install.cjs')
const { readDirect } = require('../src/packages/files.cjs')
const { tree } = require('../src/packages/tree.cjs')

// Exercise ordinary failure unwinding as well as the separate abrupt-exit
// checks. A settings failure must leave the disk and in-memory ledgers in
// agreement, including while a different preference is being changed.
async function interrupted(t, controller, point) {
  const h = await exported(t, controller)
  const { linkSync, unlinkSync } = fs
  const { id } = h.event.release
  const storage = h.storage
  let attempted = false
  h.library.storage = { ...storage, write() {
    if (!storage.values.pendingExchange) throw new Error('Settings full')
    storage.write()
  } }
  try {
    fs.linkSync = (from, to) => {
      if (to !== h.file) return linkSync(from, to)
      attempted = true
      const pending = pendingExchange(storage)
      assert.equal(pending.format, 2)
      assert.equal(pending.metadata, registrationKey(storage, id))
      assert.ok(receipts(storage).has(id))
      if (point === 'before') throw new Error('Link unavailable')
      linkSync(from, to)
      if (point === 'late') throw new Error('Late link error')
    }
    fs.unlinkSync = file => {
      if (file === path.join(h.root, storage.values.pendingExchange?.name ?? '') && point === 'both') {
        throw new Error('Both names remain')
      }
      unlinkSync(file)
    }
    const reason = point === 'both' ? /Both names/ : point === 'late' ? /Late link/ : /Settings full/
    await assert.rejects(h.install(), reason)
  } finally {
    fs.linkSync = linkSync
    fs.unlinkSync = unlinkSync
  }
  assert.equal(attempted, true)
  const pending = pendingExchange(storage)
  assert.ok(receipts(storage).has(id))
  assert.throws(() => requireIdle(storage))
  storage.values.unrelated = 3
  storage.write()
  h.reopen()
  const stage = path.join(h.root, pending.name)
  assert.equal(fs.existsSync(stage), point !== 'visible')
  assert.equal(fs.existsSync(h.file), point !== 'before')
  assert.deepEqual(pendingExchange(h.storage), pending)
  assert.throws(() => reviewExchange(h.library, h.profiles))
  assert.equal(h.home.profiles.some(profile => profile.id === id), false)
  assert.equal(h.home.games.some(game => game.id === id), false)
  if (!controller) assert.throws(() => h.library.open(id))
  return { h, pending, stage, id }
}

test('SHOP-15 an edit during the settings write cancels publication before the link', async t => {
  const h = await exported(t)
  const notice = path.join(h.target, 'NOTICE')
  h.library.storage = { ...h.storage, write() {
    h.storage.write()
    if (h.storage.values.pendingExchange) fs.writeFileSync(notice, 'Edited')
  } }
  await assert.rejects(h.install())
  assert.equal(fs.existsSync(h.file), false)
  assert.equal(fs.readFileSync(notice, 'utf8'), 'Edited')
  h.reopen()
  assert.equal(pendingExchange(h.storage), undefined)
  assert.equal(receipts(h.storage).size, 0)
})

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'
  test('UPD-01 reject changed ' + kind + ' ownership, extra links, files and duplicate IDs before recovery', async t => {
    const { h, pending, stage } = await interrupted(t, controller, 'both')
    const review = () => reviewPublication(h.library, h.profiles)
    const fail = (change, undo) => {
      const accepted = review()
      change()
      assert.throws(review)
      assert.throws(() => finishPublication(accepted, h.library, h.profiles, () => true))
      assert.ok(fs.existsSync(stage) && fs.existsSync(h.file))
      undo()
      assert.deepEqual(pendingExchange(h.storage), pending)
    }
    assert.throws(() => readDirect(h.file, 8 * 1024 ** 2))
    if (!controller) assert.throws(() => tree(h.target))
    const channels = h.library.channels
    fail(() => { h.library.channels = { readOnly: true, read: folder => channels.read(folder) } },
      () => { h.library.channels = channels })
    const extra = path.join(h.base, 'third')
    fail(() => fs.linkSync(stage, extra), () => fs.unlinkSync(extra))
    const draft = path.join(h.target, '.draft')
    fail(() => fs.writeFileSync(draft, 'Keep'), () => {
      assert.equal(fs.readFileSync(draft, 'utf8'), 'Keep')
      fs.unlinkSync(draft)
    })
    const alias = path.join(h.root, 'duplicate')
    fail(() => fs.cpSync(h.target, alias, { recursive: true }), () => fs.rmSync(alias, { recursive: true }))
    const read = h.channels.read
    fail(() => { h.channels.read = () => 'direct' }, () => { h.channels.read = read })
    const { shopReceipts } = h.storage.values
    fail(() => { delete h.storage.values.shopReceipts }, () => { h.storage.values.shopReceipts = shopReceipts })
    const bytes = fs.readFileSync(stage)
    fail(() => fs.appendFileSync(stage, ' '), () => fs.writeFileSync(stage, bytes))
    if (!controller) {
      const file = path.join(h.target, 'NOTICE')
      const note = fs.readFileSync(file)
      fail(() => fs.writeFileSync(file, 'Edited'), () => fs.writeFileSync(file, note))
    }
    fail(() => {
      fs.renameSync(stage, extra)
      fs.writeFileSync(stage, bytes, { flag: 'wx' })
    }, () => {
      assert.deepEqual(fs.readFileSync(stage), bytes)
      fs.unlinkSync(stage)
      fs.renameSync(extra, stage)
    })
    const accepted = review()
    fs.unlinkSync(stage)
    assert.throws(() => finishPublication(accepted, h.library, h.profiles, () => true))
    assert.deepEqual(pendingExchange(h.storage), pending)
    assert.ok(finishPublication(review(), h.library, h.profiles, () => true))
  })

  test('UPD-01 finish only the reviewed first ' + kind + ' at each publication step', async t => {
    for (const point of ['before', 'both', 'visible']) {
      const { h, pending, stage, id } = await interrupted(t, controller, point)
      const review = () => reviewPublication(h.library, h.profiles)
      const finish = (view, answer = true) => finishPublication(view, h.library, h.profiles, () => answer)
      const canceled = review()
      assert.equal(canceled.id, id)
      assert.equal(canceled.publication, true)
      assert.ok(!JSON.stringify(canceled).includes(h.base))
      assert.throws(() => finish({ ...canceled }))
      assert.equal(finish(canceled, false), false)
      assert.throws(() => finish(canceled))
      assert.deepEqual(pendingExchange(h.storage), pending)
      assert.equal(finish(review()), true)
      assert.equal(fs.existsSync(stage), false)
      assert.equal(fs.lstatSync(h.file).nlink, 1)
      h.reopen()
      assert.equal(pendingExchange(h.storage), undefined)
      assert.equal(h.storage.values.unrelated, 3)
      assert.equal(receipts(h.storage).get(id).digest, pending.entry)
      if (controller) assert.ok(h.home.profiles.some(profile => profile.id === id))
      else assert.equal(h.library.open(id).metadata.id, id)
    }
  })

  test('UPD-01 withhold the new ' + kind + ' on a failed rollback or interrupted publication', async t => {
    for (const point of ['before', 'late', 'both', 'visible']) {
      const { h, pending, stage } = await interrupted(t, controller, point)
      const entry = point === 'before' ? stage : h.file
      const links = point === 'both' || point === 'late' ? 2 : 1
      assert.equal(fs.lstatSync(entry).nlink, links)
      const other = await exported(t, controller)
      other.storage.values.pendingExchange = pending
      assert.throws(() => pendingExchange(other.storage))
      for (const change of [{ format: 1 }, { extra: true }, { name: '../elsewhere' }, { channel: 'direct' }]) {
        h.storage.values.pendingExchange = { ...pending, ...change }
        assert.throws(() => pendingExchange(h.storage))
      }
    }
  })
}
