'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const crypto = require('node:crypto')
const { openStorage } = require('../src/console/storage.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { checkUpdate } = require('../src/updates/check.cjs')
const { read, save, resultFor, record, history } = require('../src/updates/preferences.cjs')
const { libraryFixture } = require('./update-fixture.cjs')

const tip = 'c'.repeat(40), next = 'd'.repeat(40)
const route = { owner: '8', repository: '17', branch: 'main', commit: tip }

function repository(item, change = {}, details = {}) {
  const branch = { ...route, source: item.source, ...change }
  return {
    select: () => branch,
    inspect: () => ({ ...item, ...branch, ...details })
  }
}

test('UPD-01 save a scoped pointer and approvals, keep distinct mute and version keys after relaunch', async t => {
  const { storage, library } = libraryFixture(t)
  const item = inventory(library).items[0]
  const original = read(storage)
  assert.deepEqual(original, { automatic: [], last: null, records: [] })
  assert.equal(storage.values.updates, undefined)
  const result = await checkUpdate(item, repository(item, {}, { version: '2+one', minimum: '3' }))
  const row = resultFor(original, item, result)
  const data = save(storage, original, { automatic: [item.binding], last: 200, rows: [
    { ...row, muted: true, hidden: row.pending.reminder }] })
  const another = read(libraryFixture(t).storage)
  assert.deepEqual(another, original)
  assert.deepEqual(history(data, item), { origin: { owner: '8', repository: '17', branch: 'main' } })
  assert.ok(!JSON.stringify(data).includes(item.source))
  const root = path.dirname(storage.cartridgeFolder())
  assert.equal(JSON.stringify(data).includes(root), false)
  storage.close()
  const again = openStorage(path.dirname(root))
  try {
    const latest = read(again)
    assert.deepEqual(latest, data)
    const changed = { ...item, binding: 'e'.repeat(64) }
    assert.ok(!latest.automatic.includes(changed.binding))
    assert.equal(record(latest, changed).pending, null)
    assert.equal(record(latest, changed).muted, true)
    assert.equal(history(latest, changed).origin, null)
    const current = record(latest, item)
    assert.equal(current.pending.minimum, '3')
    assert.equal(current.pending.version, '2+one')
    assert.equal(current.hidden, current.pending.reminder)
    const same = await checkUpdate(item, repository(item, { commit: next }, { version: '2.0+two' }))
    const revised = resultFor(latest, item, same)
    assert.ok(revised.muted && revised.hidden === revised.pending.reminder)
    const later = await checkUpdate(item, repository(item, { commit: next }, { version: '2.1' }))
    assert.notEqual(resultFor(latest, item, later).pending.reminder, current.hidden)
    assert.equal(resultFor(latest, item, null).pending, null)
    assert.equal(resultFor(latest, item, null).hidden, current.hidden)
  } finally { again.close() }
})

test('UPD-04 reject changed identities before fetching any more metadata', async t => {
  const { storage, library } = libraryFixture(t)
  const item = inventory(library).items[0]
  const empty = read(storage)
  const first = await checkUpdate(item, repository(item))
  const data = save(storage, empty, { rows: [resultFor(empty, item, first)] })
  for (const change of [{ owner: '9' }, { repository: '88' }, { branch: 'development' }]) {
    const service = repository(item, change)
    let inspected = false
    service.inspect = () => { inspected = true }
    await assert.rejects(checkUpdate(item, service, history(data, item)), /source changed/)
    assert.equal(inspected, false)
  }
})

test('UPD-06 keep the original matching commit baseline through new offers and check failures', async t => {
  const { storage, library } = libraryFixture(t)
  const item = { ...inventory(library).items[0], policy: 'commit' }
  const empty = read(storage)
  const first = await checkUpdate(item, repository(item))
  assert.equal(first.available, false)
  let data = save(storage, empty, { rows: [resultFor(empty, item, first)] })
  assert.equal(history(data, item).observed.commit, tip)
  const service = repository(item, { commit: next })
  for (let i = 0; i < 3; i++) {
    const reply = await checkUpdate(item, service, history(data, item))
    assert.ok(reply.available)
    const row = resultFor(data, item, i === 1 ? null : reply)
    data = save(storage, data, { rows: [row] })
    assert.equal(history(data, item).observed.commit, tip)
    assert.equal(record(data, item).pending?.commit, i === 1 ? undefined : next)
  }
})

test('UPD-01 reject damaged, missing, stale and oversized update settings and roll back failed writes', t => {
  const { storage, library } = libraryFixture(t)
  const [game, profile] = inventory(library).items
  const empty = read(storage)
  const failed = { ...storage, write() { throw new Error('Full') } }
  assert.throws(() => save(failed, empty, { last: 50 }), /Full/)
  assert.deepEqual(read(storage), empty)
  const data = save(storage, empty, { automatic: [game.binding, profile.binding], rows: [record(empty, game)] })
  assert.throws(() => save(storage, empty, { last: 100 }))
  assert.throws(() => save(failed, data, { last: 200 }), /Full/)
  assert.deepEqual(read(storage), data)
  assert.throws(() => save(storage, data, { automatic: [game.binding, game.binding] }))
  assert.throws(() => save(storage, data, { automatic: Array(513).fill('8'.repeat(64)) }))
  assert.throws(() => save(storage, data, { rows: [{ ...record(data, game), origin: { branch: '../escape' } }] }))
  const current = storage.values.updates
  delete storage.values.updates
  assert.throws(() => read(storage))
  storage.values.updates = current
  current.data.records[0].muted = 'no'
  assert.throws(() => read(storage))
  current.checksum = crypto.createHash('sha256').update(JSON.stringify(current.data)).digest('hex')
  assert.throws(() => read(storage))
})

test('UPD-03 retain reminder choices across a channel change without carrying source access', async t => {
  const { storage, library } = libraryFixture(t)
  const item = inventory(library).items[0]
  const initial = read(storage)
  const change = await checkUpdate(item, repository(item, {}, { version: '2.0' }))
  const row = resultFor(initial, item, change)
  const prior = save(storage, initial, { automatic: [item.binding], rows: [
    { ...row, hidden: row.pending.reminder, muted: true }] })
  const direct = { ...item, key: '3'.repeat(64), binding: '1'.repeat(64) }
  const after = record(prior, direct)
  assert.ok(after.muted)
  assert.equal(after.hidden, row.pending.reminder)
  assert.equal(after.pending, null)
  assert.deepEqual(history(prior, direct), { origin: null })
  assert.ok(!prior.automatic.includes(direct.binding))
  for (const other of [{ ...direct, kind: 'controller' }, { ...direct, id: 'example.other' }]) {
    assert.equal(record(prior, other).muted, false)
    assert.equal(record(prior, other).hidden, null)
  }
  const saved = save(storage, prior, { rows: [after] })
  assert.equal(saved.records.length, 1)
  assert.ok(record(saved, item).muted)
  assert.equal(record(saved, item).pending, null)
})

test('UPD-01 read earlier source-scoped preferences and update the same entry on the next decision', async t => {
  const { storage, library } = libraryFixture(t)
  const item = inventory(library).items[0]
  const empty = read(storage)
  const result = await checkUpdate(item, repository(item, {}, { version: '3.0' }))
  const row = resultFor(empty, item, result)
  const earlier = save(storage, empty, { rows: [{ ...row, key: item.key, muted: true }] })
  const old = record(read(storage), item)
  assert.equal(old.muted, true)
  assert.deepEqual(old.pending, row.pending)
  assert.equal(record(earlier, { ...item, binding: '0'.repeat(64) }).pending, null)
  const now = save(storage, earlier, { rows: [{ ...old, muted: false }] })
  assert.equal(now.records.length, 1)
  assert.notEqual(now.records[0].key, item.key)
  assert.equal(record(read(storage), item).muted, false)
})
