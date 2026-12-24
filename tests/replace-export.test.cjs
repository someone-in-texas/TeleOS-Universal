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
const { reviewExchange, restoreExchange } = require('../src/runtime/restore-export.cjs')
const { receipts, receiptKey } = require('../src/updates/receipts.cjs')
const { pendingExchange, requireIdle } = require('../src/updates/exchange-journal.cjs')
const { reviewPin } = require('../src/updates/approvals.cjs')
const { reviewRepository } = require('../src/updates/repository.cjs')
const { repository } = require('./repository.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { channels } = require('../src/host/channels.cjs')

// Only a direct, explicit command may replace the portable test double.
// A shared Node test process can list other test files in argv.
const direct = require.main === module && !process.execArgv.includes('--test')
const [flag, build, extra] = direct ? process.argv.slice(2) : []
if (flag !== undefined) {
  assert.equal(flag, '--channels')
  assert.match(build, /^[a-f0-9]{64}$/)
  assert.equal(extra, undefined)
  require('./exchange-restart.cjs').verifyRestarts(build)
}

function backups(h) {
  return fs.readdirSync(h.root).filter(name => name.startsWith('.teleos-recovery-'))
    .map(name => path.join(h.root, name))
}

async function fixture(t, controller) {
  const h = await exported(t, controller)
  if (build) {
    const scratch = path.join(h.base, 'helper')
    fs.mkdirSync(scratch)
    Object.assign(h.channels, channels(path.resolve(__dirname, '..'), build, scratch))
  }
  return h
}

async function ready(t, controller) {
  const h = await fixture(t, controller)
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

async function interrupted(t, controller, moved = true) {
  const fixture = await ready(t, controller)
  const { h, installed, apply } = fixture
  const { exchange, read } = h.channels
  const before = structuredClone(h.storage.values)
  let lost = false
  h.channels.exchange = (...args) => {
    if (lost) throw new Error('Rollback unavailable')
    assert.ok(pendingExchange(h.storage))
    if (moved) exchange(...args)
    lost = true
    throw new Error('Exchange response lost')
  }
  h.channels.read = folder => {
    if (lost && !moved) throw new Error('Could not verify original')
    return read(folder)
  }
  await assert.rejects(apply(), /Update interrupted/)
  Object.assign(h.channels, { exchange, read })
  h.reopen()
  const pending = pendingExchange(h.storage)
  assert.equal(pending.id, installed.id)
  const backup = path.join(h.root, pending.name, installed.folder)
  return { ...fixture, before, pending, backup }
}

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'
  test('UPD-01 retain both copies and withhold an interrupted ' + kind + ' from the next launch', async t => {
    for (const moved of [false, true]) {
      const { h, pending, original, installed, before, backup } = await interrupted(t, controller, moved)
      const { pendingExchange: note, ...rest } = h.storage.values
      assert.deepEqual(rest, before)
      assert.equal(JSON.stringify(note).includes(h.base), false)
      assert.deepEqual(fs.readFileSync(moved ? path.join(backup, path.basename(h.file)) : h.file), original)
      assert.deepEqual(receipts(h.storage).get(installed.id), installed)
      assert.equal(h.channels.read(backup), 'pinned')
      assert.equal(h.channels.read(h.target), 'pinned')
      assert.throws(() => requireIdle(h.storage))
      assert.throws(() => h.library.copies.available('example.unrelated'))
      assert.ok(![...h.home.profiles, ...h.home.games].some(item => item.id === installed.id))
      if (controller) assert.equal(h.home.profileIssues.length, 1)
      else assert.throws(() => h.library.copies.open(installed.id))
      assert.throws(() => pendingExchange({ ...h.storage, approvalScope: '1'.repeat(64) }))
      for (const broken of [null, {}, { ...note, extra: true }, { ...note, name: '..' }, { ...note, checksum: '' }]) {
        h.storage.values.pendingExchange = broken
        assert.throws(() => pendingExchange(h.storage))
        assert.throws(() => requireIdle(h.storage))
      }
      h.storage.values.pendingExchange = note
      assert.deepEqual(pendingExchange(h.storage), pending)
    }
  })

  test('UPD-08 review only the recorded ' + kind + ' and restore without activating its candidate', async t => {
    for (const moved of [false, true]) {
      const { h, before, installed, pending, backup, original, preserved } = await interrupted(t, controller, moved)
      const next = fs.readFileSync(moved ? h.file : path.join(backup, path.basename(h.file)))
      const review = () => reviewExchange(h.library, h.profiles)
      const commit = (item, answer) => restoreExchange(item, h.library, h.profiles, answer)
      const first = review()
      assert.equal(first.moved, moved)
      assert.equal(first.version, installed.version)
      assert.equal(first.source, installed.source)
      assert.equal(JSON.stringify(first).includes(h.base), false)
      assert.equal(JSON.stringify(first).includes(pending.name), false)
      assert.throws(() => commit({ ...first }, assert.fail))
      assert.equal(commit(first, () => false), false)
      assert.throws(() => commit(first, assert.fail))
      const stale = review()
      h.reopen()
      assert.throws(() => commit(stale, assert.fail))
      const item = review()
      let calls = 0
      const { exchange } = h.channels
      h.channels.exchange = (...args) => {
        calls++
        exchange(...args)
        throw new Error('Lost reply after restore')
      }
      assert.equal(commit(item, candidate => candidate === item), true)
      assert.throws(() => commit(item, assert.fail))
      assert.throws(review)
      assert.equal(calls, Number(moved))
      assert.deepEqual(h.storage.values, before)
      assert.deepEqual(fs.readFileSync(h.file), original)
      assert.deepEqual(fs.readFileSync(path.join(backup, path.basename(h.file))), next)
      preserved()
    }
  })

  test('UPD-08 settle either missing ' + kind + ' name during a forward or reverse three-step move', async t => {
    for (const swapped of [false, true]) for (const missing of ['live', 'backup']) {
      const { h, pending, backup, preserved, original } = await interrupted(t, controller, swapped)
      const held = path.join(path.dirname(backup), '.previous')
      const vacant = missing === 'live' ? h.target : backup
      const inspect = () => reviewExchange(h.library, h.profiles)
      const restore = row => restoreExchange(row, h.library, h.profiles, () => true)
      const stale = inspect()
      fs.renameSync(vacant, held)
      assert.throws(() => restore(stale))
      h.reopen()
      const plan = inspect()
      assert.equal(plan.moved, swapped || missing === 'live')
      fs.mkdirSync(vacant)
      assert.throws(() => restore(plan))
      assert.throws(inspect)
      assert.deepEqual(fs.readdirSync(vacant), [])
      fs.rmdirSync(vacant)
      const { settle, exchange } = h.channels
      h.channels.settle = () => { throw new Error('Move unavailable') }
      assert.throws(() => restore(inspect()))
      assert.equal(fs.existsSync(vacant), false)
      h.channels.settle = (...args) => {
        assert.equal(args[0], 'exchange')
        assert.equal(args[1], missing)
        settle(...args)
        throw new Error('Lost move reply')
      }
      if (swapped) {
        h.channels.exchange = () => { throw new Error('Exchange stopped') }
        assert.throws(() => restore(inspect()))
        assert.equal(fs.existsSync(held), false)
        assert.deepEqual(pendingExchange(h.storage), pending)
        assert.deepEqual(fs.readFileSync(path.join(backup, path.basename(h.file))), original)
        h.channels.exchange = exchange
        h.reopen()
      }
      assert.equal(restore(inspect()), true)
      assert.equal(fs.existsSync(held), false)
      assert.ok(fs.existsSync(backup))
      preserved()
    }
  })

  test('UPD-08 preserve a changed ' + kind + ' or failed recovery and require a fresh review', async t => {
    const { h, original, preserved, pending, backup } = await interrupted(t, controller)
    const review = () => reviewExchange(h.library, h.profiles)
    const commit = (item, activate = () => true) => restoreExchange(item, h.library, h.profiles, activate)
    const note = path.join(h.root, pending.name, '.receipts.json')
    const file = path.join(backup, path.basename(h.file))
    const addition = path.join(backup, 'extra')
    const reserved = path.join(h.root, pending.name, '.previous')
    const next = fs.readFileSync(h.file)
    for (const edit of [note, file, h.file, addition, reserved]) {
      const bytes = fs.existsSync(edit) && fs.readFileSync(edit)
      const item = review()
      fs.appendFileSync(edit, 'local edit')
      assert.throws(() => commit(item))
      assert.throws(review)
      assert.ok(fs.readFileSync(edit, 'utf8').endsWith('local edit'))
      if (bytes) fs.writeFileSync(edit, bytes)
      else fs.unlinkSync(edit)
      assert.deepEqual(pendingExchange(h.storage), pending)
      assert.deepEqual(fs.readFileSync(h.file), next)
    }
    const { exchange, read } = h.channels
    const item = review()
    h.channels.read = () => 'repository'
    assert.throws(() => commit(item))
    h.channels.read = read
    h.channels.exchange = () => { throw new Error('unavailable') }
    assert.throws(() => commit(review()))
    assert.deepEqual(fs.readFileSync(h.file), next)
    h.channels.exchange = exchange
    h.library.storage = { ...h.storage, write() { throw new Error('Full') } }
    assert.throws(() => commit(review()), /Full/)
    assert.deepEqual(fs.readFileSync(h.file), original)
    h.reopen()
    assert.deepEqual(pendingExchange(h.storage), pending)
    const retry = review()
    assert.equal(retry.moved, false)
    assert.ok(commit(retry))
    preserved()
  })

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
    const unrelated = path.join(folder, 'unexpected')
    fs.writeFileSync(unrelated, 'leave intact')
    assert.throws(reveal)
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'leave intact')
    fs.unlinkSync(unrelated)
    if (!controller) {
      const entry = tree(folder).records.find(([file]) =>
        path.basename(file) !== 'cartridge.xml' && fs.statSync(file).isFile())[0]
      const bytes = fs.readFileSync(entry)
      fs.appendFileSync(entry, 'edited')
      assert.throws(reveal)
      fs.writeFileSync(entry, bytes)
    }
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
    for (const point of ['journal', 'early', 'late', 'storage', 'post']) {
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
      if (point === 'storage' || point === 'journal') {
        let writes = 0
        h.library.storage = { ...h.storage, write() {
          if (++writes === (point === 'journal' ? 1 : 2)) throw new Error('Could not save')
          h.storage.write()
        } }
      }
      await assert.rejects(apply())
      assert.equal(calls, point === 'journal' ? 0 : point === 'early' ? 1 : 2, point)
      assert.equal(backups(h).length, 1)
      if (point === 'post') {
        const file = path.join(backups(h)[0], path.basename(h.target), 'extra')
        assert.equal(fs.readFileSync(file, 'utf8'), 'keep')
      }
      preserved()
    }
  })
}

require('./owned-update.cjs').exerciseAdoption(build)

for (const controller of [false, true]) {
  const kind = controller ? 'mapping' : 'game'

  for (const visibility of ['public', 'private']) test('UPD-04 direct ' + visibility + ' ' + kind +
    ' registration, same-version update and recovery stay independent of shops', async t => {
    const h = await fixture(t, controller)
    const access = visibility === 'private' ? { revision: { privateSource: true }, authenticated: true } : {}
    const api = repository({ controller, ...access })
    const first = await api.request()
    const installed = await h.install({ confirm: review =>
      review.fingerprint === reviewRepository(first.event).fingerprint }, first.download, first.event)
    assert.equal(installed.channel, 'repository')
    assert.equal(h.channels.read(h.target), 'repository')
    assert.equal(installed.shopKey, undefined)
    assert.equal(h.storage.values.shopReceipts.format, access.authenticated ? 4 : 3)
    h.reopen()
    const scan = () => inventory(h.library, () => { throw new Error('No shop request allowed') })
    const original = scan()
    const [item] = original.items
    assert.ok(original.current(item))
    assert.equal(item.source, api.item.source)
    assert.equal(item.branch, 'main')
    assert.equal(item.direct, receiptKey(installed))
    assert.equal(item.privateSource, access.authenticated)
    assert.equal(item.pin, undefined)
    assert.equal(item.xmlOnly, controller)
    assert.equal(item.upstream, 'https://github.com/example/elsewhere')
    const progress = path.join(h.storage.gameFolder(installed.id), 'test.txt')
    fs.writeFileSync(progress, 'intact')
    const manifest = Buffer.from(api.bytes.toString().replace(controller ? 'Field Pad' : 'Example',
      controller ? 'Field Pad 2' : 'Example 2'))
    const next = repository({ installed, manifest, ...access })
    const { event, download } = await next.request()
    const target = await verifiedCopy(h.library, installed, h.stop.signal)
    const result = await replaceExport(download, event, installed, target, {
      library: h.library, catalog: h.profiles, signal: h.stop.signal,
      active: () => true, verify: async () => true,
      confirm: review => review.fingerprint === reviewRepository(event, installed).fingerprint
    })
    assert.equal(result.folder, installed.folder)
    assert.equal(result.version, installed.version)
    assert.notEqual(result.commit, installed.commit)
    assert.ok(!original.current(item))
    h.reopen()
    const checked = scan()
    const [current] = checked.items
    assert.ok(checked.current(current))
    assert.equal(current.key, item.key)
    assert.equal(current.privateSource, item.privateSource)
    assert.notEqual(current.binding, item.binding)
    assert.equal(current.previous, item.version)
    const previous = previousCopy(h.library, current)
    assert.equal(h.channels.read(previous), 'repository')
    assert.deepEqual(fs.readFileSync(path.join(previous, api.name)), api.bytes)
    assert.deepEqual(fs.readFileSync(h.file), manifest)
    assert.equal(fs.readFileSync(progress, 'utf8'), 'intact')
    if (controller) {
      assert.deepEqual(fs.readdirSync(h.target), ['Controller.xml'])
      assert.equal(h.home.profiles[0].name, 'Field Pad 2')
    } else {
      const copy = h.library.copies.records().get(item.id)
      assert.ok(copy.direct && !copy.pin && !copy.shop && !copy.source)
      assert.equal(copy.direct, receiptKey(result))
      assert.equal(h.library.open(item.id).metadata.id, item.id)
      assert.equal(h.home.games[0].title, 'Example 2')
    }
    const { values } = h.storage
    delete values.shopReceipts
    delete values.shopReceiptsInitialized
    assert.ok(!checked.current(current))
    const missing = scan()
    assert.deepEqual(missing.items, [])
    assert.equal(missing.issues.length, 1)
  })

  test('UPD-01 preserve the previous direct ' + kind + ' after a last-minute change or registry failure', async t => {
    const h = await fixture(t, controller)
    const first = await repository({ controller }).request()
    const installed = await h.install({}, first.download, first.event)
    h.reopen()
    const initial = structuredClone(h.storage.values)
    for (const failure of ['tag', 'storage']) {
      let stale = false
      const next = repository({ installed, recheck() { if (stale) throw new Error('Tag moved') } })
      const { event, download } = await next.request()
      const target = await verifiedCopy(h.library, installed, h.stop.signal)
      if (failure === 'storage') {
        h.library.storage = { ...h.storage, write() { throw new Error('Save failed') } }
      }
      await assert.rejects(replaceExport(download, event, installed, target, {
        library: h.library, catalog: h.profiles, signal: h.stop.signal,
        active: () => true, verify: async () => { stale = failure === 'tag'; return true }, confirm: () => true
      }), failure === 'tag' ? /Tag moved/ : /Save failed/)
      assert.equal(backups(h).length, failure === 'tag' ? 0 : 1)
      h.reopen()
      assert.deepEqual(h.storage.values, initial)
      assert.deepEqual(receipts(h.storage).get(installed.id), installed)
      assert.equal(h.channels.read(h.target), 'repository')
    }
  })
}
