'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { owned } = require('./owned-copy.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { verifiedCopy } = require('../src/runtime/verified-copy.cjs')
const { replaceExport } = require('../src/runtime/replace-export.cjs')
const { previousCopy } = require('../src/runtime/recovery.cjs')
const { reviewExchange, restoreExchange } = require('../src/runtime/restore-export.cjs')
const { receipts, receiptKey, localKey } = require('../src/updates/receipts.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { reviewRepository } = require('../src/updates/repository.cjs')

async function reopened(h, run) {
  h.storage.close()
  const storage = openStorage(h.base)
  try {
    const home = { game: h.library.bundled, ...new ProfileCatalog(storage, []).refresh(), media: new Map() }
    const library = new GameLibrary(h.library.appDir, h.library.target, storage, home)
    library.channels = h.library.channels
    const scan = inventory(library)
    const current = scan.items.find(item => item.id === h.original.id)
    assert.ok(scan.current(current))
    return await run(library, current, scan)
  } finally { storage.close() }
}

async function ready(t, controller, build) {
  const h = await owned(t, controller, build)
  const { settings, library, catalog } = h
  const target = await h.verify()
  const before = structuredClone(h.storage.values)
  const old = fs.readFileSync(h.file)
  const plan = await h.inspect()
  const event = h.event(plan)
  const download = await h.receive(plan)
  const update = options => replaceExport(download, event, undefined, target, {
    library, catalog, signal: settings.signal, active: () => true,
    verify: async () => true, confirm: () => true, ...options
  })
  return { ...h, target, before, old, event, update }
}

function exerciseAdoption(build) {
  for (const controller of [false, true]) {
    const kind = controller ? 'mapping' : 'game'
    test('UPD-08 first approved ' + kind + ' update keeps an unmarked original and reopens the new copy', async t => {
      const h = await ready(t, controller, build)
      const { original, target, library, api, event, folder, file } = h
      let confirmed = 0
      const progress = path.join(h.storage.gameFolder(original.id), 'progress')
      fs.writeFileSync(progress, 'keep this test value')
      const saved = await h.update({ confirm(review) {
        assert.equal(review.fingerprint, reviewRepository(event).fingerprint)
        assert.equal(library.channels.read(folder), 'direct')
        assert.deepEqual(fs.readFileSync(file), h.old)
        return ++confirmed === 1
      } })
      assert.equal(confirmed, 1)
      assert.equal(saved.source, original.source)
      assert.equal(saved.channel, 'repository')
      assert.equal(saved.folder, path.basename(folder))
      assert.equal(saved.selection, original.policy ?? null)
      assert.equal(saved.commit, event.release.commit)
      assert.equal(library.channels.read(folder), 'repository')
      assert.deepEqual(fs.readFileSync(file), api.bytes)
      await assert.rejects(h.update())
      await reopened(h, async (again, current, scan) => {
        assert.equal(scan.owned(current), false)
        assert.equal(current.direct, receiptKey(saved))
        assert.equal(current.source, original.source)
        assert.equal(current.previous, original.version)
        assert.deepEqual(receipts(again.storage).get(saved.id), saved)
        const backup = previousCopy(again, current)
        target.recovered(backup)
        assert.equal(library.channels.read(backup), 'direct')
        assert.deepEqual(fs.readFileSync(path.join(backup, path.basename(file))), h.old)
        const metadata = path.join(path.dirname(backup), '.receipts.json')
        const data = fs.readFileSync(metadata, 'utf8')
        assert.ok(!data.includes(h.base) && !data.includes('test value'))
        const note = JSON.parse(data)
        assert.equal(note.format, 2)
        assert.equal(note.before.receipt, undefined)
        assert.deepEqual(note.before.local, target.local)
        assert.deepEqual(note.after.receipt, saved)
        assert.equal(fs.readFileSync(progress, 'utf8'), 'keep this test value')
        assert.throws(() => localKey({ ...target.local, source: event.release.upstream }, saved))
        assert.throws(() => localKey({ ...target.local, commit: saved.commit }, saved))
        if (controller) {
          assert.deepEqual(fs.readdirSync(folder), ['Controller.xml'])
          assert.equal(again.home.profiles[0].manifest, saved.digest)
        } else {
          assert.ok(note.before.copy.shop && !note.after.copy.shop)
          assert.equal(note.after.copy.direct, current.direct)
          assert.equal(again.open(saved.id).metadata.id, saved.id)
        }
        await verifiedCopy(again, saved, h.settings.signal)
        fs.appendFileSync(metadata, ' ')
        assert.throws(() => previousCopy(again, current))
        fs.writeFileSync(metadata, data)
        fs.appendFileSync(path.join(backup, path.basename(file)), ' ')
        assert.throws(() => previousCopy(again, current))
      })
    })

    test('UPD-08 restore a shared ' + kind + ' after an interrupted switch to repository updates', async t => {
      const h = await ready(t, controller, build)
      const { library, catalog, folder, storage, file } = h
      const { channels } = library
      const { adopt, undoAdoption } = channels
      channels.adopt = (...args) => {
        adopt(...args)
        throw new Error('Lost adoption reply')
      }
      channels.undoAdoption = () => { throw new Error('Rollback unavailable') }
      await assert.rejects(h.update(), /Update interrupted/)
      assert.equal(channels.read(folder), 'repository')
      assert.ok(storage.values.pendingExchange)
      Object.assign(channels, { adopt, undoAdoption })
      const shelf = path.join(path.dirname(folder), storage.values.pendingExchange.name)
      const held = path.join(shelf, '.previous')
      const backup = path.join(shelf, path.basename(folder))
      fs.renameSync(controller ? backup : folder, held)
      const review = reviewExchange(library, catalog)
      assert.equal(review.moved, true)
      assert.equal(review.version, h.original.version ?? null)
      assert.ok(restoreExchange(review, library, catalog, () => true))
      assert.equal(channels.read(folder), 'direct')
      assert.equal(channels.read(backup), 'repository')
      assert.equal(fs.existsSync(held), false)
      assert.deepEqual(fs.readFileSync(file), h.old)
      assert.deepEqual(storage.values, h.before)
      await reopened(h, (again, current, scan) => {
        assert.ok(scan.owned(current))
        assert.equal(receipts(again.storage).size, 0)
        if (!controller) assert.equal(again.open(current.id).metadata.id, current.id)
      })
    })

    for (const failure of ['cancel', 'settings', 'late']) {
      test('UPD-08 preserve the shared ' + kind + ' when the update fails at ' + failure, async t => {
        const h = await ready(t, controller, build)
        const { library, folder, file, old, before, storage } = h
        const channels = library.channels
        const apply = channels.adopt
        let calls = 0
        channels.adopt = (...args) => {
          apply(...args)
          calls++
          if (failure === 'late') throw new Error('Exchange interrupted')
        }
        let writes = 0
        if (failure === 'settings') library.storage = { ...storage, write() {
          if (++writes === 2) throw new Error('Write refused')
          storage.write()
        } }
        await assert.rejects(h.update({ confirm: () => failure !== 'cancel' }),
          failure === 'late' ? /Exchange interrupted/ : failure === 'settings' ? /Write refused/ : /./)
        assert.equal(calls, failure === 'cancel' ? 0 : 1)
        assert.equal(channels.read(folder), 'direct')
        assert.deepEqual(fs.readFileSync(file), old)
        assert.deepEqual(storage.values, before)
        await reopened(h, (again, current, scan) => {
          assert.ok(scan.owned(current))
          assert.equal(receipts(again.storage).size, 0)
          assert.deepEqual(again.storage.values, before)
          assert.equal(current.digest, h.original.digest)
          if (!controller) assert.equal(again.open(current.id).metadata.id, current.id)
        })
      })
    }
  }
}

module.exports = { exerciseAdoption }
