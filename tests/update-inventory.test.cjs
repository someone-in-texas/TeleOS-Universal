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
