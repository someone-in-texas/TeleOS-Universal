'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary, unused } = require('../src/runtime/library.cjs')
const { LocalGames } = require('../src/runtime/local-games.cjs')
const { scratch } = require('../tools/scratch.cjs')

const bench = path.resolve(__dirname, '../vendor/contract/fixtures/Bench')
function setup(t, id = 'demo.road') {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'review-local-'))
  const storage = openStorage(root)
  const home = { game: { id: 'demo.included' }, profiles: [{ id: 'example.keys' }], media: new Map() }
  const library = new GameLibrary(path.join(root, 'app'), 'windows-arm64', storage, home)
  const folder = path.join(root, 'Chosen game')
  fs.cpSync(bench, folder, { recursive: true })
  const manifest = path.join(folder, 'cartridge.xml')
  const script = path.join(folder, 'site/bench.js')
  const xml = fs.readFileSync(manifest, 'utf8').replace('example.bench', id)
  fs.writeFileSync(manifest, xml)
  t.after(() => {
    storage.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const valid = () => unused(storage, home, id, true)
  const local = library.local
  const register = () => {
    local.approve(local.preview(folder), valid)
    library.refresh()
  }
  return { id, root, storage, home, library, local, folder, manifest, script, xml, valid, register }
}

test('CART-02 preserve a composed title in the active library and its saved reference', t => {
  const { storage, home, id, library, register, manifest, xml } = setup(t)
  const title = 'e\u0301👩‍👧'.repeat(40)
  fs.writeFileSync(manifest, xml.replace('Signal Bench', title))
  register()
  assert.equal(home.games.find(game => game.id === id).title, title)
  assert.equal(library.open(id).metadata.title, title)
  assert.equal(new LocalGames(storage).records()[0].title, title)
  storage.values.localGames.entries[0].title = title + 'x'
  assert.throws(() => new LocalGames(storage).records())
})

test('HOME-13 approve one exact source once and expose no path or package bytes to Home', async t => {
  const { home, id, folder, manifest, script, valid, library, local, storage } = setup(t)
  const approved = local.preview(manifest)
  assert.ok(!JSON.stringify(approved).includes(folder))
  assert.throws(() => local.approve({ ...approved }, valid))
  assert.throws(() => local.approve(approved, valid))
  const next = local.preview(folder)
  assert.equal(next.replacing, false)
  local.approve(next, valid)
  assert.throws(() => local.approve(next, valid))
  library.refresh()
  assert.deepEqual(home.games.map(x => x.id), ['demo.included', id])
  assert.equal(home.games[1].external, true)
  assert.ok(!JSON.stringify(home).includes(folder))
  assert.equal(local.folder(id), folder)
  assert.equal(unused(storage, home, id), false)
  assert.equal(local.preview(folder).replacing, true)
  local.cancel()
  const reopened = new LocalGames(storage)
  assert.equal(reopened.folder(id), folder)
  const { access } = library.open(id)
  const prior = fs.readFileSync(script, 'utf8')
  fs.writeFileSync(script, 'changed')
  const response = access.serve(new Request(access.origin + 'bench.js'))
  assert.equal(await response.text(), prior)
  assert.throws(() => library.open(id))
})

test('CART-08 dates prompt a rescan for known entries and manifests only', t => {
  const { id, home, library, register, folder, manifest, storage } = setup(t)
  const { History } = require('../src/console/history.cjs')
  const history = new History(storage)
  register()
  const initial = home.games[1]
  const entry = path.join(folder, 'site/index.html')
  history.start(initial)
  history.pause()
  assert.equal(library.checkForChanges(), false)
  fs.writeFileSync(path.join(folder, 'outside.txt'), 'untouched')
  assert.equal(library.checkForChanges(), false)
  for (const file of [manifest, entry]) {
    fs.utimesSync(file, 1500000000, 1500000000)
    assert.equal(library.checkForChanges(), true)
    assert.equal(library.checkForChanges(), false)
    assert.equal(home.games[1].id, id)
    assert.equal(history.status(home.games[1]).unread, false)
  }
  fs.appendFileSync(entry, ' ')
  assert.equal(library.checkForChanges(initial), true)
  assert.ok(library.retained)
  assert.equal(home.missingGames[0].id, id)
  assert.throws(() => library.open(id))
  assert.ok(!JSON.stringify(home).includes(folder))
})

test('CART-08 stale files need another review while a suspended game can retain its old snapshot', t => {
  const { id, home, register, library, script, manifest, xml, storage } = setup(t)
  register()
  const running = home.games[1]
  fs.appendFileSync(script, ' ')
  library.refresh(running)
  assert.ok(library.retained)
  assert.equal(home.games.at(-1), running)
  assert.equal(home.missingGames[0].id, id)
  assert.throws(() => library.open(id))
  library.refresh()
  assert.deepEqual(home.games, [home.game])
  assert.equal(unused(storage, home, id), false)
  register()
  assert.deepEqual(home.missingGames, [])
  assert.equal(library.open(id).metadata.id, id)
  fs.writeFileSync(manifest, xml.replace('1.0.0', '1.0.1'))
  assert.throws(() => library.open(id))
  register()
  assert.equal(library.open(id).metadata.version, '1.0.1')
})

test('HOME-11 forgetting removes only the external reference and preserves the source, history and save', t => {
  const { id, local, register, library, home, storage, manifest, xml } = setup(t)
  register()
  const marker = path.join(storage.gameFolder(id), 'marker')
  fs.writeFileSync(marker, 'progress')
  storage.values.records = { [id]: { title: 'Earlier title', days: { '2026-04-02': 4000 } } }
  local.forget(id)
  library.refresh()
  assert.deepEqual(home.games, [home.game])
  assert.equal(fs.readFileSync(manifest, 'utf8'), xml)
  assert.equal(fs.readFileSync(marker, 'utf8'), 'progress')
  assert.equal(storage.values.records[id].days['2026-04-02'], 4000)
  assert.equal(local.preview(manifest).played, true)
  assert.throws(() => library.open(id))
})

test('HOME-13 reject copies with a different ID owner, source, game mode or path', t => {
  const { id, folder, local, manifest, valid, register, xml, root, storage } = setup(t, 'example.bench')
  fs.appendFileSync(manifest, ' ')
  assert.throws(() => local.preview(folder))
  for (const change of [xml.replace(id, 'teleos.comet-run'), xml.replace(id, 'teleos.another'),
    xml.replace(id, 'local.orbit-arcade.relay'), xml.replace('offline', 'https')]) {
    fs.writeFileSync(manifest, change)
    assert.throws(() => local.preview(folder))
  }
  fs.writeFileSync(manifest, xml)
  register()
  const elsewhere = path.join(root, 'Same')
  fs.cpSync(bench, elsewhere, { recursive: true })
  assert.throws(() => local.preview(elsewhere))
  fs.writeFileSync(manifest, xml.replace(id, 'other'))
  assert.throws(() => local.preview(manifest))
  local.forget(id)
  fs.writeFileSync(manifest, xml)
  assert.throws(() => local.preview(storage.cartridgeFolder()))
  let current = true
  const review = local.preview(folder)
  assert.throws(() => local.approve(review, () => {
    const answer = valid() && current
    current = false
    return answer
  }))
  assert.deepEqual(local.records(), [])
})

test('CART-01 refuse changed package selection, duplicate ID and swapped or missing source on activation', t => {
  const { valid, script, folder, local, storage } = setup(t)
  const pending = local.preview(folder)
  fs.appendFileSync(script, '\n')
  assert.throws(() => local.approve(pending, valid))
  const swapped = local.preview(folder)
  const prior = folder + '-previous'
  fs.renameSync(folder, prior)
  fs.cpSync(prior, folder, { recursive: true })
  assert.throws(() => local.approve(swapped, valid))
  const final = local.preview(folder)
  fs.cpSync(folder, path.join(storage.cartridgeFolder(), 'Other'), { recursive: true })
  assert.throws(() => local.approve(final, valid))
  assert.deepEqual(local.records(), [])
})

test('CART-01 an unavailable personal directory leaves the reviewed build available', t => {
  const { storage, home, root } = setup(t)
  const unavailable = { ...storage, cartridgeFolder() { throw Error('Unavailable') } }
  new GameLibrary(path.join(root, 'app'), 'linux-arm64', unavailable, home)
  assert.deepEqual(home.games, [home.game])
  assert.equal(home.gameIssues.length, 1)
})

test('HOME-13 a failed write preserves the earlier registration and malformed records confer no access', t => {
  const { home, library, local, storage, id, valid, folder, root, register } = setup(t)
  register()
  const before = structuredClone(storage.values.localGames)
  const current = { ...storage, write() { throw Error('Write failed') } }
  const other = new LocalGames(current)
  assert.throws(() => other.forget(id), /Write failed/)
  assert.deepEqual(storage.values.localGames, before)
  const review = local.preview(folder)
  storage.values.localGames.entries[0].title = 'Changed'
  assert.throws(() => local.approve(review, valid))
  for (const bad of [{ version: 2 }, { version: 1, entries: [null] },
    { version: 1, entries: [...before.entries, ...before.entries] },
    { version: 1, entries: [{ ...before.entries[0], folder: root }] }]) {
    storage.values.localGames = bad
    library.refresh()
    assert.deepEqual(home.games, [home.game])
    assert.equal(home.gameIssues.length, 1)
    assert.throws(() => local.open(id))
  }
})

test('CART-03 require fresh file review when a game starts or stops requesting network access', t => {
  const { id, xml, folder, manifest, library, local, valid, register } = setup(t)
  register()
  assert.equal(library.open(id).network, 'offline')
  fs.writeFileSync(manifest, xml.replace('offline', 'https'))
  assert.throws(() => library.open(id))
  const reviewed = local.preview(folder)
  assert.equal(reviewed.network, 'https')
  assert.equal(reviewed.replacing, true)
  local.approve(reviewed, valid)
  const { access, network } = library.open(id)
  assert.equal(network, 'https')
  assert.ok(!access.allow({ url: 'https://relay.example.net/', method: 'GET', resourceType: 'xhr' }))
  assert.ok(!Object.hasOwn(local.records()[0], 'network'))
  fs.writeFileSync(manifest, xml)
  assert.throws(() => library.open(id))
  register()
  assert.equal(library.open(id).network, 'offline')
})
