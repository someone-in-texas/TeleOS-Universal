'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary, unused } = require('../src/runtime/library.cjs')
const { receipt, records } = require('../src/runtime/game-copies.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { snapshot } = require('../src/runtime/shop-project.cjs')
const { project } = require('../src/packages/project.cjs')
const { tree } = require('../src/packages/tree.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { scratch } = require('../tools/scratch.cjs')

const id = 'examples.satellite'
function create(t, repository = '') {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'receipt-'))
  const storage = openStorage(base)
  t.after(() => { storage.close(); fs.rmSync(base, { recursive: true, force: true }) })
  const root = storage.cartridgeFolder()
  const source = path.join(base, 'shop')
  const folder = path.join(source, 'Packages/Satellite')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(source, 'TeleOS-Shop.xml'),
    '<shop format="1"><name>Astro</name><publisher>Test</publisher><version>1</version>' +
    '<description>Offline</description><id>examples.astro</id><collection name="Space">' +
    '<cartridge><folder>Packages/Satellite</folder></cartridge></collection></shop>')
  fs.writeFileSync(path.join(folder, 'cartridge.xml'), '<cartridge schema="1" id="' + id + '">' +
    '<title>Satellite</title><version>1</version>' + repository + '<icon src="icon.png"/><runtime type="web"/></cartridge>')
  fs.writeFileSync(path.join(folder, 'icon.png'), encode({ width: 1, height: 1, rgba: Buffer.from([40, 1, 5, 255]) }))
  fs.writeFileSync(path.join(folder, 'index.html'), '<!doctype html><title>Satellite</title>')
  fs.writeFileSync(path.join(folder, 'NOTICE'), 'Keep this file.')
  const { shop } = snapshot({ library: path.dirname(root), value: source })
  const target = path.join(root, id)
  fs.cpSync(folder, target, { recursive: true })
  const record = receipt(shop, shop.items[id], tree(folder).digest, project(folder).fingerprint)
  const home = { game: { id: 'example.bench' }, profiles: [], media: new Map() }
  const library = new GameLibrary(path.join(base, 'app'), 'windows-x64', storage, home)
  library.channels = { read: () => 'direct' }
  return { base, storage, home, library, source, target, record }
}

test('UPD-04 a local shop copy requires its receipt even with a declared shared upstream', t => {
  const upstream = 'https://github.com/example/satellite'
  const { storage, library, record } = create(t, '<repository>' + upstream + '</repository>')
  library.copies.remember(record)
  library.refresh()
  const found = inventory(library)
  assert.equal(found.items[0].source, upstream)
  assert.ok(found.current(found.items[0]))
  delete storage.values.gameCopies
  storage.write()
  assert.ok(!found.current(found.items[0]))
  assert.deepEqual(inventory(library).items, [])
})

test('SHOP-15 an accepted game survives removing its shop and reopening the library without source access', t => {
  const { base, storage, home, library, source, target, record } = create(t)
  assert.equal(home.games.length, 1)
  assert.throws(() => library.open(id))
  library.copies.remember(record)
  assert.throws(() => library.copies.remember(record))
  fs.rmSync(source, { recursive: true })
  library.refresh()
  assert.deepEqual(home.gameIssues, [])
  assert.equal(home.games.length, 2)
  assert.equal(home.games[0].external, false)
  assert.ok(home.media.has(home.games[0].cover))
  assert.equal(library.manifest(id), path.join(target, 'cartridge.xml'))
  assert.equal(library.open(id).metadata.id, id)
  assert.equal(unused(storage, home, id), false)
  assert.equal(JSON.stringify(storage.values.gameCopies).includes(base), false)
  assert.equal(JSON.stringify(storage.values.gameCopies).includes('Satellite'), false)
  storage.close()
  const again = openStorage(base)
  try {
    const next = new GameLibrary(path.join(base, 'app'), 'linux-arm64', again,
      { game: { id: 'example.other' }, media: new Map(), profiles: [] })
    assert.equal(next.open(id).metadata.id, id)
    assert.deepEqual(next.copies.records().get(id), record)
  } finally { again.close() }
})

test('SHOP-15 changed runtime refuses a relaunch without losing the suspended snapshot or source', t => {
  const { home, library, record, target, source } = create(t)
  library.copies.remember(record)
  library.refresh()
  const running = home.games[0]
  fs.appendFileSync(path.join(target, 'index.html'), '<script>changed</script>')
  assert.throws(() => library.open(id))
  library.refresh(running)
  assert.ok(library.retained && home.games.includes(running))
  assert.ok(home.media.has(running.cover))
  assert.throws(() => library.open(id))
  library.refresh()
  assert.equal(home.games.length, 1)
  assert.ok(!home.media.has(running.cover))
  assert.ok(fs.existsSync(source))
  assert.ok(fs.existsSync(path.join(target, 'NOTICE')))
})

test('UPD-01 no new approval with a missing receipt target or damaged registry, even after a stale scan', t => {
  const { home, storage, library, record, target } = create(t)
  library.copies.remember(record)
  library.copies.available('example.next')
  fs.renameSync(target, target + '-moved')
  library.refresh()
  assert.ok(home.gameIssues.some(value => value.includes('missing')))
  assert.throws(() => library.copies.available('example.next'))
  assert.equal(unused(storage, home, id), false)
  const saved = storage.values.gameCopies
  for (const value of [null, [], {}, { ...saved, version: 2 }, { ...saved, entries: [] },
    { ...saved, checksum: 'f'.repeat(64) }]) {
    storage.values.gameCopies = value
    assert.throws(() => records(storage))
    assert.throws(() => library.copies.available('example.next'))
    library.refresh()
    assert.equal(home.games.length, 1)
    assert.ok(home.gameIssues.some(value => value.includes('receipts')))
  }
})

test('SHOP-15 reject paths in receipts and keep an unrecorded publication inactive', t => {
  const { base, library, home, record } = create(t)
  for (const change of [{ id: '../bad' }, { id: 'COM1' }, { source: 'folder' }, { extra: true },
    { runtime: null }, { manifest: 1 }]) assert.throws(() => library.copies.remember({ ...record, ...change }))
  fs.writeFileSync(path.join(base, 'console-v1/state.json'), '{"format":1,"edited":true}')
  assert.throws(() => library.copies.remember(record))
  assert.equal(library.copies.records().size, 0)
  library.refresh()
  assert.equal(home.games.length, 1)
  assert.throws(() => library.open(id))
})
