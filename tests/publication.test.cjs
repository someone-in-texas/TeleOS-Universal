'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { exported } = require('./activate.cjs')
const { pendingExchange, requireIdle, registrationKey } = require('../src/updates/exchange-journal.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { reviewExchange } = require('../src/runtime/restore-export.cjs')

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

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'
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
