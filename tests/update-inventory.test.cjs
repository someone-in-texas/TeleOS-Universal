'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { inventory } = require('../src/updates/inventory.cjs')
const { libraryFixture, gameID, source, padSource } = require('./update-fixture.cjs')

test('UPD-04 read sources only from live personal games and profiles, with no local paths in the result', t => {
  const { base, storage, library, home } = libraryFixture(t)
  const original = structuredClone(storage.values)
  const found = inventory(library)
  assert.deepEqual(found.items.map(({ id, kind, source }) => [kind, id, source]), [
    ['game', gameID, source], ['controller', 'example.test-pad', padSource]])
  assert.deepEqual(found.issues, [])
  for (const item of found.items) {
    assert.ok(Object.isFrozen(item))
    assert.equal(found.current(item), true)
    assert.equal(found.current({ ...item }), false)
    assert.match(item.key, /^[a-f0-9]{64}$/)
  }
  assert.equal(JSON.stringify(found).includes(base), false)
  assert.deepEqual(storage.values, original)
  home.games = structuredClone(home.games)
  home.profiles = structuredClone(home.profiles)
  assert.equal(inventory(library).items.length, 0)
  assert.ok(found.items.every(item => !found.current(item)))
})

test('UPD-04 a Git folder, file or empty marker blocks fallback to the declared upstream', t => {
  const { library, folder, padFile } = libraryFixture(t)
  const previous = inventory(library)
  const marker = path.join(folder, '.git')
  fs.mkdirSync(marker)
  fs.writeFileSync(path.join(path.dirname(padFile), '.git'), '')
  assert.ok(previous.items.every(item => !previous.current(item)))
  const found = inventory(library)
  assert.deepEqual(found.items, [])
  assert.equal(found.issues.length, 2)
  fs.rmdirSync(marker)
  fs.writeFileSync(marker, 'gitdir: elsewhere')
  assert.deepEqual(inventory(library).items, [])
})

test('UPD-01 changes to a registration or manifest stop the check before a new source is used', t => {
  const { library, home, storage, folder, gameFile, padFile, xml, pad } = libraryFixture(t)
  const old = inventory(library)
  fs.writeFileSync(gameFile, xml.replace(source, source + '-renamed'))
  fs.writeFileSync(padFile, pad.replace(padSource, padSource + '-renamed'))
  assert.ok(old.items.every(item => !old.current(item)))
  assert.deepEqual(inventory(library).items, [])
  library.refresh(home.games.find(game => game.id === gameID))
  assert.equal(home.missingGames.length, 1)
  assert.deepEqual(inventory(library).items, [])
  library.local.approve(library.local.preview(folder), () => true)
  library.refresh()
  const current = inventory(library)
  assert.equal(current.items[0].source, source + '-renamed')
  assert.notEqual(current.items[0].binding, old.items[0].binding)
  library.local.forget(gameID)
  assert.equal(current.current(current.items[0]), false)
  assert.deepEqual(inventory(library).items, [])
  storage.values.gameCopies = {}
  assert.throws(() => inventory(library))
})

test('UPD-01 state replacement and library moves invalidate the original authority', t => {
  const a = libraryFixture(t), b = libraryFixture(t)
  const first = inventory(a.library), second = inventory(b.library)
  assert.deepEqual(first.items.map(item => item.key), second.items.map(item => item.key))
  assert.notDeepEqual(first.items.map(item => item.binding), second.items.map(item => item.binding))
  const state = path.join(path.dirname(a.storage.cartridgeFolder()), 'state.json')
  fs.writeFileSync(state, '{}')
  assert.throws(() => inventory(a.library))
  assert.ok(first.items.every(item => !first.current(item)))
  assert.ok(second.items.every(item => second.current(item)))
})

test('UPD-04 skip bundled and unlinked packages even with a matching display identity', t => {
  const { library } = libraryFixture(t, null)
  assert.deepEqual(inventory(library).items.map(item => item.source), [padSource])
})

test('UPD-08 refuse a direct update when a shop receipt is lost or the channel cannot be checked', t => {
  const { library, folder, padFile } = libraryFixture(t)
  const seen = inventory(library)
  assert.equal(seen.items.length, 2)
  for (const channels of [null, {}, { read() { throw new Error('Unsupported') } }, { read: () => 'unknown' },
    { read: () => 'pinned' }]) {
    library.channels = channels
    const current = inventory(library)
    assert.deepEqual(current.items, [])
    assert.equal(current.issues.length, 2)
    assert.ok(seen.items.every(item => !seen.current(item)))
  }
  const visited = []
  library.channels = { read(value) { visited.push(value); return value === folder ? 'direct' : 'pinned' } }
  const selected = inventory(library)
  assert.deepEqual(visited, [folder, path.dirname(padFile)])
  assert.deepEqual(selected.items.map(item => item.id), [gameID])
})

test('UPD-08 group eligible marker reads for display and recheck each action independently', t => {
  const { library, folder, padFile } = libraryFixture(t)
  const controller = path.dirname(padFile)
  const markers = new Map([[folder, 'direct'], [controller, 'direct']])
  const groups = [], reads = []
  library.channels.scan = folders => {
    groups.push(folders)
    return new Map(markers)
  }
  library.channels.read = name => {
    reads.push(name)
    return markers.get(name)
  }
  const first = inventory(library)
  assert.deepEqual(groups, [[folder, controller]])
  assert.deepEqual(reads, [])
  assert.equal(first.items.length, 2)
  markers.set(folder, 'pinned')
  assert.equal(first.current(first.items[0]), false)
  assert.equal(first.current(first.items[1]), true)
  assert.deepEqual(reads, [folder, controller])
  const second = inventory(library)
  assert.deepEqual(second.items.map(item => item.kind), ['controller'])
  assert.match(second.issues.join(), /original shop/)
  assert.equal(groups.length, 2)
  markers.delete(controller)
  const missing = inventory(library)
  assert.deepEqual(missing.items, [])
  assert.equal(missing.issues.length, 2)
  assert.match(missing.issues[1], /original folder/)
  assert.deepEqual(reads, [folder, controller])
})

test('UPD-08 exclude checkouts and games with no update source from marker requests', t => {
  for (const reference of [null, source]) {
    const { folder, library, padFile } = libraryFixture(t, reference)
    if (reference) fs.mkdirSync(path.join(folder, '.git'))
    const calls = []
    library.channels.scan = folders => { calls.push(...folders); return new Map(folders.map(f => [f, 'direct'])) }
    library.channels.read = name => { calls.push(name); return 'direct' }
    assert.equal(inventory(library).items.length, 1)
    assert.deepEqual(calls, [path.dirname(padFile)])
  }
})

test('UPD-08 never infer a direct update from a failed or incomplete group response', t => {
  const { library, folder } = libraryFixture(t)
  library.channels.scan = () => { throw new Error('unavailable') }
  assert.throws(() => inventory(library))
  library.channels.scan = () => undefined
  assert.throws(() => inventory(library))
  library.channels.scan = () => new Map([[folder, 'direct']])
  const result = inventory(library)
  assert.deepEqual(result.items.map(item => item.id), [gameID])
  assert.match(result.issues.join(), /original folder/)
})
