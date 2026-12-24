'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary, unused } = require('../src/runtime/library.cjs')
const { locate } = require('../src/runtime/game-search.cjs')
const { inventory } = require('../src/updates/inventory.cjs')

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'own-games-'))
  const home = { game: { id: 'demo.bundled' }, profiles: [{ id: 'demo.keys' }], media: new Map() }
  const storage = openStorage(base)
  const root = storage.cartridgeFolder()
  const library = new GameLibrary(base, 'linux-arm64', storage, home)
  const local = library.local
  let active = storage
  t.after(() => {
    active.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  function reopen() {
    active.close()
    active = openStorage(base)
    const restored = { game: library.bundled, profiles: home.profiles, media: new Map() }
    return new GameLibrary(base, 'linux-arm64', active, restored)
  }
  function add(name, id, parent = root) {
    const folder = path.join(parent, name)
    fs.mkdirSync(folder, { recursive: true })
    const xml = '<cartridge schema="1" id="' + id + '"><title>Garden</title>' +
      '<repository>https://github.com/example/garden</repository><runtime type="web"/></cartridge>'
    fs.writeFileSync(path.join(folder, 'cartridge.xml'), xml)
    fs.writeFileSync(path.join(folder, 'index.html'), '<title>Day one</title>')
    return folder
  }
  function approve(choice) {
    const folder = locate(choice)
    const review = local.preview(folder, choice)
    local.approve(review, () => unused(storage, home, choice.id, true, folder))
    library.refresh()
    return review
  }
  return { base, root, home, library, local, storage, reopen, add, approve }
}

test('CART-01 initial discovery has no playback authority and approved copies sort before the bundle and externals', t => {
  const { base, root, home, library, local, storage, add, approve, reopen } = setup(t)
  const external = add('Away', 'demo.away', base)
  local.approve(local.preview(external), () => true)
  const second = add('Z', 'demo.z')
  const first = add('A', 'demo.a')
  for (const name of ['.hidden', 'MyShOpS', 'Parent/Deep']) add(name, 'demo.skip')
  library.refresh()
  assert.deepEqual(home.pendingGames.map(r => r.id), ['demo.a', 'demo.z'])
  assert.ok(!JSON.stringify(home).includes(root))
  assert.throws(() => library.open('demo.a'))
  assert.throws(() => local.preview(first))
  assert.equal(approve(home.pendingGames[1]).personal, true)
  approve(home.pendingGames[0])
  assert.deepEqual(home.games.map(g => g.id), ['demo.a', 'demo.z', 'demo.bundled', 'demo.away'])
  assert.deepEqual(home.pendingGames, [])
  assert.deepEqual(storage.values.personalGames.entries.map(r => r.folder), ['Z', 'A'])
  assert.equal(storage.values.localGames.entries[0].folder, external)
  assert.equal(local.folder('demo.z'), second)
  assert.equal(library.manifest('demo.a'), path.join(first, 'cartridge.xml'))
  assert.equal(unused(storage, home, 'demo.a'), false)
  const restored = reopen()
  assert.deepEqual(restored.home.games.map(g => g.id), ['demo.a', 'demo.z', 'demo.bundled', 'demo.away'])
  assert.equal(restored.open('demo.a').metadata.id, 'demo.a')
  restored.local.forget('demo.a')
  restored.refresh()
  assert.equal(restored.home.pendingGames[0].id, 'demo.a')
  assert.throws(() => restored.open('demo.a'))
  assert.equal(fs.readFileSync(path.join(first, 'index.html'), 'utf8'), '<title>Day one</title>')
})

test('CART-01 direct roots never capture a neighboring project or bypass the change review', t => {
  const { home, library, root, add, approve } = setup(t)
  add('', 'demo.root')
  library.refresh()
  assert.equal(locate(home.pendingGames[0]), root)
  approve(home.pendingGames[0])
  const previous = home.games[0]
  assert.equal(library.open('demo.root').metadata.id, 'demo.root')
  add('Other', 'demo.other')
  assert.throws(() => library.open('demo.root'))
  library.refresh(previous)
  assert.ok(library.retained)
  assert.deepEqual(home.pendingGames, [])
  assert.equal(home.missingGames[0].id, 'demo.root')
  fs.unlinkSync(path.join(root, 'cartridge.xml'))
  library.refresh()
  assert.equal(home.pendingGames[0].id, 'demo.other')
})

test('CART-01 changed files, duplicate IDs, protected packages and links require attention', t => {
  const { home, library, storage, local, root, add, approve } = setup(t)
  const first = add('A', 'demo.first')
  const duplicate = add('B', 'demo.first')
  add('Included', 'demo.bundled')
  add('Controls', 'demo.keys')
  const project = add('Checkout', 'demo.git')
  fs.mkdirSync(path.join(project, '.git'))
  const shop = add('Shop', 'demo.shop')
  fs.writeFileSync(path.join(shop, 'TeleOS-Shop.xml'), 'not a game')
  library.refresh()
  assert.equal(home.gameIssues.length, 5)
  assert.equal(home.pendingGames.length, 1)
  assert.equal(locate(home.pendingGames[0]), first)
  assert.throws(() => approve(home.pendingGames[0]))
  fs.renameSync(duplicate, duplicate + '-moved')
  fs.renameSync(duplicate + '-moved', path.join(root, '.backup'))
  approve(home.pendingGames[0])
  fs.appendFileSync(path.join(first, 'index.html'), 'new')
  library.refresh()
  assert.equal(home.missingGames[0].id, 'demo.first')
  assert.throws(() => library.open('demo.first'))
  const review = local.preview(first)
  assert.ok(review.replacing)
  local.approve(review, () => unused(storage, home, review.id, true, first))
  library.refresh()
  assert.equal(library.open(review.id).metadata.id, review.id)
  fs.renameSync(first, path.join(root, '.prior'))
  fs.symlinkSync(path.join(root, '.prior'), first, 'junction')
  library.refresh()
  assert.throws(() => library.open(review.id))
  assert.equal(home.missingGames[0].id, review.id)
})

test('UPD-08 unreadable receipts and invalid personal records never authorize fallback', t => {
  const { root, home, library, storage, add, approve } = setup(t)
  add('A', 'demo.first')
  storage.values.shopReceiptsInitialized = true
  library.refresh()
  assert.deepEqual(home.pendingGames, [])
  delete storage.values.shopReceiptsInitialized
  library.refresh()
  approve(home.pendingGames[0])
  library.channels = { read: () => 'pinned' }
  assert.equal(inventory(library).items.length, 0)
  library.channels = { read: () => 'direct' }
  assert.equal(inventory(library).items.length, 1)
  const before = structuredClone(storage.values.personalGames)
  for (const folder of [root, '../A', '.hidden', 'MyControllers', 'MyShops', 'nested/game', null]) {
    storage.values.personalGames = structuredClone(before)
    storage.values.personalGames.entries[0].folder = folder
    library.refresh()
    assert.throws(() => library.open('demo.first'))
    assert.deepEqual(home.pendingGames, [])
  }
})
