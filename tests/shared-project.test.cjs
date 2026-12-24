'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { selection } = require('./shared-selection.cjs')
const { externalProject, originalFolder } = require('../src/runtime/shared-project.cjs')
const { activateExport, destination } = require('../src/runtime/public-install.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { reviewRepository } = require('../src/updates/repository.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { gameID, source } = require('./update-fixture.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')

async function ready(t) {
  const h = await selection(t)
  const { library, software, original, shared, storage, api, folder } = h
  const root = storage.cartridgeFolder()
  const target = path.join(root, gameID)
  const marked = new Map()
  const inode = dir => fs.statSync(dir, { bigint: true }).ino
  Object.assign(library.channels, {
    mark(dir, channel) {
      assert.equal(dir, target)
      assert.equal(channel, 'repository')
      marked.set(inode(dir), channel)
    },
    read(dir) { return marked.get(inode(dir)) ?? 'direct' }
  })
  const extra = path.join(folder, 'private.notes')
  fs.writeFileSync(extra, 'Unrelated')
  const { signal } = api.stop
  const prepare = () => externalProject(library, software.scan, original, shared, signal)
  const project = await prepare()
  const plan = await h.inspect()
  const event = h.event(plan)
  const review = reviewRepository(event)
  const download = await h.receive(plan)
  const install = (overrides = {}) => activateExport(download, event, {
    library, project, signal, active: () => true, verify: () => true,
    confirm: fresh => fresh.fingerprint === review.fingerprint, ...overrides
  })
  return { ...h, root, target, extra, project, prepare, plan, install }
}

test('UPD-04 switch an external reference to a managed game, leaving its original and progress intact', async t => {
  const h = await ready(t)
  const { library, original, folder, plan, storage, target, root, project } = h
  const progress = path.join(storage.gameFolder(gameID), 'test.txt')
  fs.writeFileSync(progress, 'score 3')
  assert.ok(h.software.scan.project(original))
  assert.throws(() => destination(library, plan.release))
  assert.throws(() => destination(library, plan.release, undefined, { ...project }))
  assert.equal(destination(library, plan.release, undefined, project).root, root)
  const before = fs.readdirSync(folder).sort()
  const receipt = await h.install()
  assert.equal(receipt.channel, 'repository')
  assert.equal(receipt.source, source)
  assert.deepEqual(library.local.records(), [])
  assert.equal(library.channels.read(target), 'repository')
  assert.equal(library.channels.read(folder), 'direct')
  assert.deepEqual(fs.readdirSync(folder).sort(), before)
  assert.equal(fs.readFileSync(h.gameFile, 'utf8'), h.xml)
  assert.equal(fs.readFileSync(h.extra, 'utf8'), 'Unrelated')
  assert.ok(!fs.existsSync(path.join(target, 'private.notes')))
  assert.equal(receipts(storage).get(gameID).commit, receipt.commit)
  assert.throws(() => project.current())
  storage.close()
  const reopened = openStorage(h.base)
  try {
    const home = { game: { id: 'example.bench' }, media: new Map(), profiles: [] }
    const fresh = new GameLibrary(path.join(h.base, 'app'), 'linux-arm64', reopened, home)
    fresh.channels = library.channels
    const [item] = inventory(fresh).items
    assert.equal(item.id, original.id)
    assert.equal(item.source, source)
    assert.equal(item.upstream, source + '-unrelated')
    assert.equal(item.version, '2')
    assert.ok(item.direct && !item.pin)
    assert.equal(originalFolder(fresh, item), folder)
    assert.equal(fresh.open(gameID).metadata.id, gameID)
    assert.equal(fs.readFileSync(progress, 'utf8'), 'score 3')
    assert.ok(!JSON.stringify(home.games).includes(folder))
    fs.writeFileSync(h.gameFile, 'Edited by author')
    assert.throws(() => originalFolder(fresh, item))
    assert.equal(fresh.open(gameID).metadata.id, gameID)
  } finally { reopened.close() }
})

test('UPD-04 edits, checkouts, competing markers, stale grants and lost confirmation stop the switch', async t => {
  for (const failure of ['edit', 'checkout', 'marker', 'conflict', 'stale', 'cancel', 'full', 'detached']) {
    const h = await ready(t)
    const { library, storage, target, folder } = h
    const before = structuredClone(storage.values)
    const page = path.join(folder, 'index.html')
    const old = fs.readFileSync(page)
    let changes = {}
    switch (failure) {
      case 'edit': changes.verify = () => { fs.writeFileSync(page, 'Author edit'); return true }; break
      case 'checkout': fs.mkdirSync(path.join(folder, '.git')); break
      case 'marker': library.channels.read = () => 'pinned'; break
      case 'conflict': fs.mkdirSync(target); fs.writeFileSync(path.join(target, 'draft'), 'Keep'); break
      case 'stale': changes.project = { ...h.project }; break
      case 'cancel': changes.confirm = () => false; break
      case 'full': storage.values.unrelated = 'a'.repeat(4 * 1024 * 1024); break
      case 'detached': changes.confirm = () => { fs.writeFileSync(page, 'Author edit'); return true }; break
    }
    await assert.rejects(h.install(changes), undefined, failure)
    delete storage.values.unrelated
    assert.deepEqual(storage.values, before, failure)
    assert.equal(library.local.records()[0].folder, folder)
    if (failure === 'conflict') assert.equal(fs.readFileSync(path.join(target, 'draft'), 'utf8'), 'Keep')
    else assert.ok(!fs.existsSync(target), failure)
    assert.equal(fs.readFileSync(h.gameFile, 'utf8'), h.xml)
    if (failure === 'edit' || failure === 'detached') {
      assert.equal(fs.readFileSync(page, 'utf8'), 'Author edit')
      fs.writeFileSync(page, old)
    }
    assert.equal(library.open(gameID).metadata.id, gameID)
    storage.checkCurrent()
  }
})

test('UPD-04 a failed final manifest link restores both ledgers and the original playable reference', async t => {
  const h = await ready(t)
  const original = fs.linkSync
  const saved = structuredClone(h.storage.values)
  let attempted = 0
  try {
    fs.linkSync = (from, to) => {
      if (to === path.join(h.target, 'cartridge.xml')) {
        attempted++
        assert.equal(h.library.local.records().length, 0)
        assert.equal(receipts(h.storage).get(gameID).channel, 'repository')
        throw new Error('Cannot link manifest')
      }
      return original(from, to)
    }
    await assert.rejects(h.install(), /Cannot link manifest/)
  } finally { fs.linkSync = original }
  assert.equal(attempted, 1)
  assert.ok(!fs.existsSync(h.target))
  assert.deepEqual(h.storage.values, saved)
  assert.equal(h.library.open(gameID).metadata.id, gameID)
  h.storage.checkCurrent()
})

test('UPD-04 a stopped first publication never rewrites or reattaches the external project', async t => {
  const { reviewPublication, finishPublication } = require('../src/runtime/resume-install.cjs')
  const h = await ready(t)
  const { library, storage, target } = h
  const trial = path.join(storage.gameFolder(gameID), 'score')
  fs.writeFileSync(trial, 'five')
  const { linkSync } = fs
  try {
    fs.linkSync = (from, to) => {
      linkSync(from, to)
      if (to === path.join(target, 'cartridge.xml')) throw new Error('Stopped')
    }
    await assert.rejects(h.install(), /Stopped/)
  } finally { fs.linkSync = linkSync }
  storage.close()
  const reopened = openStorage(h.base)
  try {
    const home = { game: { id: 'example.bench' }, media: new Map(), profiles: [] }
    const fresh = new GameLibrary(path.join(h.base, 'app'), 'linux-arm64', reopened, home)
    fresh.channels = library.channels
    assert.throws(() => fresh.open(gameID))
    const review = reviewPublication(fresh)
    assert.equal(review.source, source)
    assert.ok(finishPublication(review, fresh, undefined, () => true))
    fresh.refresh()
    assert.equal(fresh.open(gameID).metadata.id, gameID)
    assert.equal(originalFolder(fresh, inventory(fresh).items[0]), h.folder)
    assert.equal(fs.readFileSync(h.gameFile, 'utf8'), h.xml)
    assert.equal(fs.readFileSync(h.extra, 'utf8'), 'Unrelated')
    assert.equal(fs.readFileSync(trial, 'utf8'), 'five')
  } finally { reopened.close() }
})
