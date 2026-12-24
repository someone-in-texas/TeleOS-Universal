'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { GameLibrary, gameLock, relayID, unused } = require('../src/runtime/library.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { scratch } = require('../tools/scratch.cjs')
const orbit = require('../reference/mac/orbit.json')
const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'game-library-'))
  const storage = openStorage(base)
  const home = { game: { id: 'example.bench' }, profiles: [{ id: 'example.keys' }], media: new Map() }
  const folder = storage.cartridgeFolder()
  const library = new GameLibrary(path.join(base, 'app'), 'linux-arm64', storage, home)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  return { base, storage, folder, library, home }
}

test('CART-01 isolate the library from shop folders, invalid copies and unapproved package bytes', t => {
  const { base, folder, library, home } = setup(t)
  fs.cpSync(fixtures, path.join(base, 'Shops'), { recursive: true })
  fs.cpSync(path.join(fixtures, 'Bench'), path.join(folder, '.temporary'), { recursive: true })
  library.refresh()
  assert.deepEqual(home.games, [home.game])
  assert.deepEqual(home.gameIssues, [])
  fs.cpSync(path.join(fixtures, 'Bench'), path.join(folder, relayID), { recursive: true })
  fs.cpSync(path.join(fixtures, 'Bench'), path.join(folder, 'Other'), { recursive: true })
  fs.symlinkSync(path.join(folder, relayID), path.join(folder, 'Linked'), 'junction')
  library.refresh()
  assert.deepEqual(home.games, [home.game])
  assert.equal(home.gameIssues.length, 3)
  assert.ok(!home.gameIssues.join('').includes(folder))
  assert.throws(() => library.open(relayID))
  assert.throws(() => library.open('other.game'))
  assert.equal(home.media.size, 0)
})

test('HOME-10 retain the suspended revision for Resume after losing its source without granting a relaunch', t => {
  const { library, home } = setup(t)
  const running = { id: relayID, title: 'Synthetic title' }
  const original = home.game
  library.refresh(running)
  assert.deepEqual(home.games, [original, running])
  assert.equal(library.retained, true)
  home.game = running
  assert.throws(() => library.open(relayID))
  library.refresh()
  assert.deepEqual(home.games, [original])
  assert.equal(home.game, original)
})

test('SHOP-15 keep both notices and the complete game independent of the original shop', () => {
  assert.equal(Object.keys(gameLock).length, 10)
  for (const name of ['LICENSE', 'NOTICE']) assert.equal(gameLock[name], orbit.files[name])
  for (const key of Object.keys(gameLock)) {
    if (!['LICENSE', 'NOTICE'].includes(key)) {
      assert.equal(gameLock[key], orbit.files['Shops/Orbit Arcade/packages/Orbit Relay/' + key])
    }
  }
  for (const key of ['TeleOS-Shop.xml', 'pad.webp', 'Controller.xml', 'assets/sky.webp']) {
    assert.ok(!Object.hasOwn(gameLock, key))
  }
})

test('SHOP-15 recheck IDs on disk across games and controllers, including copies added during review', t => {
  const { storage, home, folder } = setup(t)
  assert.equal(unused(storage, home, 'example.bench'), false)
  assert.equal(unused(storage, home, 'example.keys'), false)
  assert.equal(unused(storage, home, relayID), true)
  const controllers = storage.controllerFolder()
  fs.cpSync(path.join(fixtures, 'Pad'), path.join(controllers, 'Pad'), { recursive: true })
  assert.equal(unused(storage, home, 'example.test-pad'), false)
  const other = path.join(folder, 'Example')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'cartridge.xml'), '<cartridge schema="1" id="' + relayID + '"/>')
  assert.equal(unused(storage, home, relayID), false)
  fs.writeFileSync(path.join(controllers, 'Controller.xml'), '<unknown/>')
  assert.equal(unused(storage, home, 'sample.unused'), false)
})

test('SHOP-15 reserve installed cartridge IDs before opening any pages or granting access', t => {
  const { storage, home, folder } = setup(t)
  const other = path.join(folder, 'Example')
  fs.mkdirSync(other)
  const file = path.join(other, 'cartridge.xml')
  const id = 'example.survey'
  for (const [owner, field] of [
    [id, '<title><![CDATA[Survey]]></title>'],
    ['&#x85;' + id + '&#x200B;', '<title>Survey</title>'],
    [id, '<version><![CDATA[1.0]]></version>'],
    [id, '<custom><![CDATA[legacy]]></custom>'],
    [id, '<title><b minimumTeleOSVersion="3">Invalid</b></title>']
  ]) {
    const xml = '<cartridge schema="1" id="' + owner + '">' + field +
      '<runtime type="web" network="https"/></cartridge>'
    fs.writeFileSync(file, xml)
    assert.equal(unused(storage, home, id), false)
    assert.equal(unused(storage, home, 'example.other'), true)
    assert.equal(fs.readFileSync(file, 'utf8'), xml)
  }
})

test('SHOP-15 a listing cannot authorize a controller import with a different digest', t => {
  const { storage } = setup(t)
  const catalog = new ProfileCatalog(storage, [])
  const view = catalog.preview(path.join(fixtures, 'Keys'))
  assert.throws(() => catalog.preview(path.join(fixtures, 'Pad'), '0'.repeat(64)), /changed/)
  assert.throws(() => catalog.install(view, () => true), /canceled/)
  assert.deepEqual(catalog.refresh().profiles, [])
})
