'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { GameManager } = require('../src/console/game-manager.cjs')
const { ProfileManager, pickerOptions } = require('../src/console/profile-manager.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { controlsAvailable } = require('../src/console/commands.cjs')
const { scratch } = require('../tools/scratch.cjs')

function setup(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'desktop-game-'))
  const storage = openStorage(root)
  t.after(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
  const home = { profiles: [], shops: [], media: new Map(), game: { id: 'demo.included', title: 'Starter' } }
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const library = new GameLibrary(path.join(root, 'app'), menu.target, storage, home)
  const host = { menu, storage, library, ready: true, active: true, toast() {}, capture: { pending: new Set() },
    gallery: {}, window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false } }
  host.profiles = new ProfileManager(host)
  const folder = path.join(root, 'Test game')
  fs.mkdirSync(folder)
  const file = path.join(folder, 'cartridge.xml')
  const page = path.join(folder, 'index.html')
  const id = 'test.planets'
  const xml = '<cartridge schema="1" id="' + id + '"><title>Planets</title><runtime type="web"/></cartridge>'
  fs.writeFileSync(file, xml)
  fs.writeFileSync(page, '<h1>Hello</h1>')
  const result = { filePaths: [file], canceled: false }
  const shown = []
  const manager = new GameManager(host, async () => result, selected => shown.push(selected))
  async function send(...actions) {
    for (const action of actions) {
      const effect = menu.action(action)
      if (effect) await manager.action(effect)
      manager.sync()
    }
  }
  menu.action('add')
  menu.action('click-manual')
  return { host, storage, library, manager, menu, result, send, shown, folder, file, id, page, xml }
}

test('CART-08 a library refresh remembers the first approved revision and notices a later same-day edit', async t => {
  const { menu, storage, send, library, id, file, page, xml } = setup(t)
  const lastPlayed = new Date(2024, 1, 29, 22, 40).getTime()
  const record = storage.values.records[id] = { title: 'Planets', lastPlayed, days: {} }
  fs.writeFileSync(file, xml.replace('<runtime', '<updated>2024-02-29</updated><runtime'))
  await send('click-chooseGame')
  assert.ok(!Object.hasOwn(record, 'revision'))
  await send('click-' + menu.layer.action)
  const original = menu.contextGame
  assert.equal(original.id, id)
  assert.equal(typeof record.revision, 'string')
  assert.equal(menu.history.status(original).unread, false)
  const first = record.revision
  fs.appendFileSync(page, '<p>Second edit</p>')
  library.refresh()
  await send('add', 'click-manual', 'click-missing-0', 'click-reviewAgain')
  assert.equal(menu.layer.key, 'localReview')
  await send('click-' + menu.layer.action)
  assert.equal(menu.contextGame.id, id)
  assert.notEqual(menu.contextGame.entryHash, original.entryHash)
  assert.equal(menu.history.status(menu.contextGame).unread, true)
  assert.deepEqual(record, { title: 'Planets', lastPlayed, days: {}, revision: first })
})

test('HOME-13 desktop review has no path, defaults to Cancel and binds only the latest choice', async t => {
  for (const os of ['win32', 'darwin', 'linux']) {
    const { properties, filters } = pickerOptions(os, true)
    assert.ok(properties.includes('openFile') && !properties.includes('multiSelections'))
    assert.equal(properties.includes('openDirectory'), os === 'darwin')
    assert.equal(filters[0].name, 'cartridge.xml')
  }
  const { menu, send, host, library, folder, id, result } = setup(t)
  await send('click-githubGame')
  assert.equal(menu.layer.key, 'manual') // no helper in the local-only fixture
  await send('click-chooseGame')
  assert.equal(menu.layer.key, 'localReview')
  assert.equal(menu.layer.focus, 'back')
  const old = menu.layer.action
  assert.ok(!controlsAvailable(host))
  assert.ok(!JSON.stringify(menu.view()).includes(folder))
  await send('select')
  assert.equal(menu.layer.key, 'manual')
  result.filePaths = [folder]
  await send('click-chooseGame', 'click-' + old)
  assert.equal(menu.layer.key, 'localReview')
  assert.deepEqual(library.local.records(), [])
  await send('click-' + menu.layer.action)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.contextGame.id, id)
  assert.equal(menu.home.games.length, 2)
  assert.equal(menu.view().game.title, 'Planets')
  assert.equal(library.local.folder(id), folder)
})

test('HOME-13 reject interruptions during the sheet, review and controller handoff', async t => {
  for (const change of [
    h => { h.menu.full = true }, h => { h.menu.pad = true }, h => { h.active = false },
    h => { h.window.isFullScreen = () => true }, h => { h.log = {} }, h => { h.ending = true },
    h => { h.transitioning = true }, h => { h.sheetOpen = true }, h => { h.profiles.busy = true },
    h => { h.gallery.saving = true }, h => { h.capture.pending.add('home') }
  ]) {
    const first = setup(t)
    first.manager.choose = async () => { change(first.host); return first.result }
    await first.send('click-chooseGame')
    assert.equal(first.menu.layer.key, 'manual')
    const { menu, host, library, send, manager } = setup(t)
    await send('click-chooseGame')
    const review = menu.layer.review
    change(host)
    await manager.action('applyLocal')
    manager.sync()
    assert.equal(menu.layer.key, 'manual')
    assert.deepEqual(library.local.records(), [])
    assert.throws(() => library.local.approve(review, () => true))
  }
  const { menu, send, manager } = setup(t)
  await send('click-chooseGame')
  assert.equal(menu.action('select', true), undefined)
  manager.sync()
  assert.equal(menu.layer.key, 'manual')
  assert.equal(menu.items.length, 1)
})

test('HOME-13 eligibility and content are rechecked before registration', async t => {
  for (const mode of ['duplicate', 'source', 'running']) {
    const { send, menu, host, page, id, library } = setup(t)
    await send('click-chooseGame')
    if (mode === 'source') fs.appendFileSync(page, 'changed')
    if (mode === 'duplicate') menu.home.profiles.push({ id })
    if (mode === 'running') host.live = { revision: { id } }
    await send('click-' + menu.layer.action)
    assert.equal(menu.layer.key, 'problem')
    assert.deepEqual(library.local.records(), [])
  }
})

test('HOME-11 reveal a verified file, guard suspension and remove only the reference', async t => {
  const { host, menu, send, shown, file, id, xml, library } = setup(t)
  await send('click-chooseGame')
  await send('click-' + menu.layer.action, 'details', 'click-revealGame')
  assert.deepEqual(shown, [file])
  menu.full = true
  await send('click-revealGame', 'click-forgetGame')
  assert.deepEqual(shown, [file])
  assert.equal(menu.layer.key, 'details')
  menu.full = false
  menu.suspended = true
  await send('click-forgetGame')
  assert.equal(menu.layer.key, 'details')
  menu.suspended = false
  await send('click-forgetGame')
  assert.equal(menu.layer.focus, 'back')
  host.live = { revision: { id } }
  await send('click-' + menu.layer.action)
  assert.equal(menu.layer.key, 'details')
  host.live = null
  await send('click-forgetGame', 'select', 'click-forgetGame')
  assert.equal(menu.layer.key, 'forgetGame')
  assert.equal(library.local.records().length, 1)
  await send('click-' + menu.layer.action)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.home.games.length, 1)
  assert.deepEqual(library.local.records(), [])
  assert.equal(fs.readFileSync(file, 'utf8'), xml)
})

test('CART-08 require an exact ID for a new review and preserve unread updates when resuming', async t => {
  const { host, menu, file, send, id, xml, library } = setup(t)
  await send('click-chooseGame')
  await send('click-' + menu.layer.action)
  const revision = menu.home.game
  menu.history.start(revision)
  menu.history.pause()
  host.live = { revision }
  menu.suspended = true
  fs.writeFileSync(file, xml.replace(id, 'test.another'))
  library.refresh(revision)
  await send('add', 'click-manual', 'click-missing-0')
  assert.ok(!menu.items.some(row => row.key === 'forgetGame'))
  await send('click-reviewAgain')
  assert.equal(menu.layer.key, 'problem')
  fs.writeFileSync(file, xml.replace('<runtime', '<version>2.0</version><runtime'))
  await send('back', 'click-reviewAgain')
  assert.match(menu.view().panel.text, /existing saves/)
  await send('click-' + menu.layer.action)
  assert.equal(menu.contextGame.version, '2.0')
  assert.ok(menu.history.status(menu.contextGame).unread)
  menu.history.start(revision)
  menu.history.pause()
  assert.ok(menu.history.status(menu.contextGame).unread)
  assert.equal(library.open(id).metadata.version, '2.0')
})

test('CART-01 browse a collection on any desktop and authorize only the chosen game', async t => {
  const { folderOptions } = require('../src/console/game-manager.cjs')
  for (const platform of ['win32', 'darwin', 'linux']) {
    const { properties } = folderOptions(platform)
    assert.ok(properties.includes('openDirectory') && !properties.includes('openFile'))
    assert.equal(properties.includes('noResolveAliases'), platform === 'darwin')
    assert.equal(properties.includes('dontAddToRecent'), platform === 'win32')
  }
  const { send, menu, library, result, folder, xml, id, manager, host } = setup(t)
  const set = path.join(path.dirname(folder), 'Set')
  fs.mkdirSync(set)
  result.filePaths = [set]
  await send('click-chooseGames')
  assert.equal(menu.layer.key, 'problem')
  await send('back')
  for (const name of ['C', 'B', 'A']) {
    const child = path.join(set, name)
    fs.cpSync(folder, child, { recursive: true })
    if (name === 'B') fs.writeFileSync(path.join(child, 'cartridge.xml'), xml.replace(id, 'test.second'))
  }
  await send('click-chooseGames')
  assert.equal(menu.layer.key, 'foundGames')
  assert.match(menu.view().panel.text, /Skipped 1/)
  assert.ok(!JSON.stringify(menu.view()).includes(set))
  assert.ok(!controlsAvailable(host))
  host.active = false
  manager.sync()
  assert.equal(menu.layer.key, 'manual')
  host.active = true
  await send('click-chooseGames', 'click-found-0', 'back', 'click-found-1')
  assert.equal(menu.layer.key, 'localReview')
  assert.equal(menu.layer.review.id, 'test.second')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(library.local.records(), [])
  await send('click-' + menu.layer.action)
  assert.deepEqual(library.local.records().map(r => r.folder), [path.join(set, 'B')])
  assert.equal(menu.contextGame.id, 'test.second')
  assert.throws(() => library.open(id))
})

test('HOME-13 require a fresh picker after replacing the collection or adding a higher priority manifest', async t => {
  const { send, result, menu, folder, library, xml } = setup(t)
  const set = path.join(path.dirname(folder), 'Set')
  fs.mkdirSync(set)
  fs.cpSync(folder, path.join(set, 'Copy'), { recursive: true })
  result.filePaths = [set]
  await send('click-chooseGames')
  fs.renameSync(set, set + '-old')
  fs.cpSync(set + '-old', set, { recursive: true })
  await send('click-found-0')
  assert.equal(menu.layer.key, 'problem')
  await send('back', 'back', 'click-chooseGames', 'click-found-0')
  assert.equal(menu.layer.key, 'localReview')
  fs.writeFileSync(path.join(set, 'cartridge.xml'), xml)
  await send('click-' + menu.layer.action)
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(library.local.records(), [])
  result.filePaths = [folder]
  await send('back', 'back', 'click-chooseGames')
  assert.equal(menu.layer.key, 'localReview')
})

test('CART-01 review personal additions through Add Game and All Games without changing a shop channel', async t => {
  const { send, storage, menu, library, folder, id, host } = setup(t)
  const owned = path.join(storage.cartridgeFolder(), 'Ready')
  fs.cpSync(folder, owned, { recursive: true })
  assert.ok(!menu.items.some(r => r.key === 'reviewGames'))
  library.refresh()
  await send('click-reviewGames')
  assert.equal(menu.layer.key, 'foundGames')
  assert.ok(!JSON.stringify(menu.view()).includes(owned))
  assert.equal(menu.layer.focus, 'found-0')
  host.library.channels = { read: () => 'pinned' }
  await send('select')
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(library.local.records(), [])
  host.library.channels = { read: () => 'direct' }
  await send('back', 'select')
  assert.equal(menu.layer.key, 'localReview')
  host.library.channels = { read: () => 'repository' }
  await send('click-' + menu.layer.action)
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(library.local.records(), [])
  host.library.channels = { read: () => 'direct' }
  menu.shelf()
  menu.show('library')
  await send('click-reviewGames', 'select')
  assert.match(menu.view().panel.text, /MyCartridges/)
  await send('click-' + menu.layer.action)
  assert.equal(menu.contextGame.id, id)
  assert.equal(library.open(id).metadata.id, id)
  assert.equal(library.local.folder(id), owned)
  await send('details', 'click-forgetGame')
  await send('click-' + menu.layer.action)
  assert.equal(menu.home.games.length, 1)
  assert.equal(menu.home.pendingGames[0].id, id)
  assert.throws(() => library.open(id))
  assert.ok(fs.statSync(path.join(owned, 'cartridge.xml')).isFile())
})
