'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { exported } = require('./activate.cjs')
const { updateSource } = require('./upgrade.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')
const { replaceExport } = require('../src/runtime/replace-export.cjs')
const { previousCopy } = require('../src/runtime/recovery.cjs')
const { receipts, receiptKey } = require('../src/updates/receipts.cjs')
const { reviewPin } = require('../src/updates/approvals.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { channels } = require('../src/host/channels.cjs')

// Only a direct, explicit command may replace the portable test double.
const [, , flag, build, extra] = process.argv
if (flag !== undefined) {
  assert.equal(flag, '--channels')
  assert.match(build, /^[a-f0-9]{64}$/)
  assert.equal(extra, undefined)
}

function backups(h) {
  return fs.readdirSync(h.root).filter(name => name.startsWith('.teleos-recovery-'))
    .map(name => path.join(h.root, name))
}

async function ready(t, controller) {
  const h = await exported(t, controller)
  if (build) {
    const scratch = path.join(h.base, 'helper')
    fs.mkdirSync(scratch)
    Object.assign(h.channels, channels(path.resolve(__dirname, '..'), build, scratch))
  }
  const installed = await h.install()
  h.reopen()
  const original = fs.readFileSync(h.file)
  const before = structuredClone(h.storage.values)
  const api = updateSource(h, installed)
  const { plan, event, download } = await api.request()
  const target = await verifiedCopy(h.library, installed, h.stop.signal)
  const apply = (options, source = target) => replaceExport(download, event, installed, source, {
    active: () => true, verify: async () => true, confirm: () => true,
    library: h.library, catalog: h.profiles, signal: h.stop.signal, ...options
  })
  function preserved() {
    assert.deepEqual(fs.readFileSync(h.file), original)
    assert.deepEqual(h.storage.values, before)
    assert.equal(h.channels.read(h.target), 'pinned')
    h.reopen()
    assert.deepEqual(h.storage.values, before)
    if (!controller) assert.equal(h.library.open(installed.id).metadata.id, installed.id)
    else assert.equal(h.home.profiles[0].manifest, installed.digest)
  }
  return { h, installed, api, event, plan, download, target, original, apply, preserved }
}

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'
  test('UPD-08 exchange the verified ' + kind + ' once and reopen with an intact independent backup', async t => {
    const { h, installed, api, event, apply, original, target } = await ready(t, controller)
    let sequence = 0
    const folder = h.storage.gameFolder(installed.id)
    const progress = path.join(folder, 'progress.txt')
    fs.writeFileSync(progress, 'keep this test record')
    const result = await apply({
      verify: async () => {
        assert.equal(sequence++, 0)
        assert.deepEqual(fs.readFileSync(h.file), original)
        const [recovery] = backups(h)
        assert.ok(!fs.existsSync(path.join(recovery, installed.folder, path.basename(h.file))))
        return true
      },
      confirm: review => {
        assert.equal(sequence++, 1)
        assert.equal(review.fingerprint, reviewPin(event, installed).fingerprint)
        assert.deepEqual(fs.readFileSync(h.file), original)
        return true
      }
    })
    assert.equal(sequence, 2)
    assert.equal(result.commit, event.release.commit)
    assert.deepEqual(receipts(h.storage).get(installed.id), result)
    assert.equal(h.channels.read(h.target), 'pinned')
    assert.notDeepEqual(fs.readFileSync(h.file), original)
    const files = backups(h)
    assert.equal(files.length, 1)
    const backup = path.join(files[0], installed.folder)
    target.recovered(backup)
    const data = fs.readFileSync(path.join(files[0], '.receipts.json'), 'utf8')
    assert.ok(!data.includes(h.base) && !data.includes('test record'))
    const note = JSON.parse(data)
    assert.deepEqual(note.before.receipt, installed)
    assert.deepEqual(note.after.receipt, result)
    assert.deepEqual(fs.readFileSync(path.join(backup, path.basename(h.file))), original)
    h.reopen()
    assert.deepEqual(receipts(h.storage).get(installed.id), result)
    assert.deepEqual(inventory(h.library).items, [])
    const found = inventory(h.library, () => ({ ...api.upgrade, spec: api.spec }))
    const [item] = found.items
    assert.ok(found.current(item))
    assert.equal(item.previous, installed.version)
    assert.ok(!JSON.stringify(item).includes(path.basename(files[0])))
    assert.equal(previousCopy(h.library, item), backup)
    assert.equal(fs.readFileSync(progress, 'utf8'), 'keep this test record')
    await verifiedCopy(h.library, result, h.stop.signal)
    await assert.rejects(apply())
    if (controller) {
      assert.equal(h.home.profiles[0].version, '1.3')
      assert.deepEqual(fs.readdirSync(h.target), ['Controller.xml'])
      assert.deepEqual(h.home.profileIssues, [])
      assert.equal(note.before.copy, undefined)
    } else {
      assert.equal(h.library.open(installed.id).metadata.id, installed.id)
      assert.equal(h.home.games[0].version, '2.0')
      assert.equal(tree(h.target).digest, result.content)
      assert.equal(tree(backup).digest, installed.content)
      assert.equal(note.before.copy.pin, receiptKey(installed))
      assert.equal(note.after.copy.pin, receiptKey(result))
      assert.deepEqual(h.home.gameIssues, [])
    }
  })

  test('UPD-03 refuse a changed or misplaced previous ' + kind + ' copy', async t => {
    const { h, installed, api, apply } = await ready(t, controller)
    await apply()
    h.reopen()
    const found = inventory(h.library, () => ({ ...api.upgrade, spec: api.spec }))
    const [item] = found.items
    const reveal = () => previousCopy(h.library, item)
    const folder = reveal()
    const shelf = path.dirname(folder)
    const note = path.join(shelf, '.receipts.json')
    const original = fs.readFileSync(note)
    fs.appendFileSync(note, ' ')
    assert.throws(reveal)
    fs.writeFileSync(note, original)
    const moved = path.join(shelf, '.old')
    fs.renameSync(folder, moved)
    assert.throws(reveal)
    if (process.platform !== 'win32') {
      fs.symlinkSync(moved, folder)
      assert.throws(reveal)
      fs.unlinkSync(folder)
    }
    fs.renameSync(moved, folder)
    assert.equal(reveal(), folder)
    assert.throws(() => previousCopy(h.library, { ...item, commit: installed.commit }))
    const data = h.storage.values.shopReceipts
    const { createHash } = require('node:crypto')
    for (const change of [{ name: '..' }, { after: '1'.repeat(64) }, { version: item.version }, { extra: true }]) {
      const recovery = [{ ...data.recovery[0], ...change }]
      const checksum = createHash('sha256').update(JSON.stringify([data.entries, recovery])).digest('hex')
      h.storage.values.shopReceipts = { ...data, recovery, checksum }
      assert.throws(reveal)
      assert.throws(() => receipts(h.storage))
    }
    h.storage.values.shopReceipts = data
    fs.appendFileSync(path.join(folder, path.basename(h.file)), ' ')
    assert.throws(reveal)
    assert.ok(found.current(item))
  })

  test('UPD-08 a stale approval or interrupted ' + kind + ' transfer cannot replace the original', async t => {
    for (const fail of ['verify', 'consent', 'changed', 'extra', 'cancel', 'marker', 'tamper', 'clone']) {
      const { h, apply, target, download, preserved } = await ready(t, controller)
      const check = {
        verify() {
          if (fail === 'changed') h.home.games = []
          if (fail === 'extra') fs.writeFileSync(path.join(h.target, 'Extra'), 'keep')
          if (fail === 'cancel') h.stop.abort()
          if (fail === 'marker') {
            const read = h.channels.read
            h.channels.read = dir => dir === h.target ? read(dir) : 'direct'
          }
          return fail !== 'verify'
        },
        confirm() { return fail !== 'consent' }
      }
      if (fail === 'changed') h.home.profiles = []
      if (fail === 'tamper') download.files.get(path.basename(h.file)).fill(0)
      await assert.rejects(apply(check, fail === 'clone' ? { ...target } : target), fail)
      assert.equal(backups(h).length, 0, fail)
      if (fail === 'extra') {
        assert.equal(fs.readFileSync(path.join(h.target, 'Extra'), 'utf8'), 'keep')
        fs.unlinkSync(path.join(h.target, 'Extra'))
      }
      preserved()
    }
  })

  test('UPD-08 rollback on early, late, storage or post-check failure for the ' + kind, async t => {
    for (const point of ['early', 'late', 'storage', 'post']) {
      const { h, apply, preserved } = await ready(t, controller)
      let calls = 0
      const exchange = h.channels.exchange
      h.channels.exchange = (...args) => {
        calls++
        if (point === 'early') throw new Error('No exchange support')
        exchange(...args)
        if (calls === 1 && point === 'late') throw new Error('Lost response')
        if (calls === 1 && point === 'post') fs.writeFileSync(path.join(h.target, 'extra'), 'keep')
      }
      if (point === 'storage') {
        h.library.storage = { ...h.storage, write() { throw new Error('Could not save') } }
      }
      await assert.rejects(apply())
      assert.equal(calls, point === 'early' ? 1 : 2, point)
      assert.equal(backups(h).length, 1)
      if (point === 'post') {
        const file = path.join(backups(h)[0], path.basename(h.target), 'extra')
        assert.equal(fs.readFileSync(file, 'utf8'), 'keep')
      }
      preserved()
    }
  })
}
