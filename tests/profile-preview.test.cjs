'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { command } = require('./build-command.cjs')
const { pair } = require('./profile-fixture.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { takeProfile } = require('../tools/build.cjs')
const { host } = require('../tools/targets.cjs')
const { openCartridge, openHome, profileScope } = require('../src/runtime/cartridge.cjs')
const { GameLibrary, unused } = require('../src/runtime/library.cjs')
const { storageBase, openStorage } = require('../src/console/storage.cjs')

const target = host().id
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const selection = ['--profile', 'pair.local.json', '--root', 'cobalt=cobalt export', '--root', 'violet=violet export']

function setup(t) {
  const cwd = fs.mkdtempSync(path.join(scratch().temp, 'fork-'))
  const close = []
  t.after(() => {
    for (const store of close) store.close()
    fs.rmSync(cwd, { recursive: true, force: true })
  })
  for (const file of ['vendor', 'reference', 'contract.lock.json', 'LICENSE', 'NOTICE', 'targets.json',
    'package.json', 'package-lock.json', 'tools', 'src']) {
    fs.cpSync(path.join(__dirname, '..', file), path.join(cwd, file), { recursive: true })
  }
  const build = (...args) => command(process.execPath, ['tools/build.cjs', target, ...args], { cwd })
  function app(...args) {
    const result = build(...args)
    assert.equal(result.status, 0, result.stderr)
    return path.join(cwd, result.stdout.match(/out\/[a-z0-9-]+/)[0], 'app')
  }
  const temp = path.join(cwd, '.local', 'tmp')
  fs.mkdirSync(temp, { recursive: true })
  return { cwd, app, build, close, temp: fs.mkdtempSync(path.join(temp, 'universal-')) }
}

test('CART-01 select each bundled game and its own cover by identity, including unversioned games', async t => {
  const { cwd, app, temp, close } = setup(t)
  pair(cwd)
  const dir = app(...selection)
  const home = openHome(dir, target)
  const storage = openStorage(temp)
  close.push(storage)
  const library = new GameLibrary(dir, target, storage, home)
  const ids = ['example.cobalt', 'example.violet']
  assert.deepEqual(home.games.map(game => game.id), ids)
  assert.equal(home.profiles.length, 0)
  assert.equal(home.games[0].version, null)
  assert.equal(home.games[1].version, '1.2')
  assert.ok(Object.isFrozen(home.bundledGames))
  assert.equal(home.media.size, 2)
  assert.throws(() => openCartridge(dir, target))
  assert.throws(() => openCartridge(dir, target, 'example.bench'))
  assert.throws(() => library.open('example.missing'))
  assert.throws(() => library.manifest('example.missing'))
  library.verifyBundled()
  for (const game of home.games) {
    const source = path.join(cwd, game.title + ' export', 'Sample')
    assert.equal(unused(storage, home, game.id), false)
    assert.deepEqual(home.media.get(game.cover), fs.readFileSync(path.join(source, 'icon.png')))
    assert.deepEqual(fs.readFileSync(library.manifest(game.id)), fs.readFileSync(path.join(source, 'cartridge.xml')))
    home.game = game
    const { access, metadata } = library.open(game.id)
    assert.equal(metadata.id, game.id)
    assert.equal(access.entry, 'teleos://' + game.id + '/index.html')
    const response = access.serve(new Request(access.entry))
    assert.equal(await response.text(), fs.readFileSync(path.join(source, 'index.html'), 'utf8'))
    assert.equal(access.owns(library.open(ids.find(id => id !== game.id)).access.entry), false)
  }
  const page = path.join(path.dirname(library.manifest(ids[1])), 'index.html')
  fs.writeFileSync(page, 'changed')
  assert.equal(library.checkForChanges(), true)
  assert.ok(home.gameIssues.length)
  assert.throws(() => library.verifyBundled())
  assert.throws(() => library.open(ids[1]))
  assert.equal(library.open(ids[0]).metadata.id, ids[0])
  assert.equal(home.game.id, ids[1])
})

test('CART-08 folder order and the unread digest limit are independent of package identity and asset checks', t => {
  const { cwd, app } = setup(t)
  const doc = pair(cwd)
  const limit = 2 * 1024 ** 2
  for (const [index, item] of doc.resources.entries()) {
    item.destination = 'Cartridges/' + (index ? 'B' : 'A')
    const bytes = Buffer.alloc(limit + index, 65 + index)
    fs.writeFileSync(path.join(cwd, item.root + ' export', 'Sample', 'index.html'), bytes)
    item.files['index.html'] = digest(bytes)
  }
  fs.writeFileSync(path.join(cwd, 'pair.local.json'), JSON.stringify(doc))
  const dir = app(...selection)
  const game = openHome(dir, target).games
  assert.deepEqual(game.map(view => view.id), ['example.violet', 'example.cobalt'])
  assert.equal(game[0].entryHash, doc.resources[0].files['index.html'])
  assert.equal(game[1].entryHash, null)
  assert.equal(openCartridge(dir, target, game[1].id).metadata.id, game[1].id)
  const file = path.join(dir, '..', 'resources', doc.resources[1].destination, 'index.html')
  fs.writeFileSync(file, Buffer.alloc(limit + 1, 67))
  assert.throws(() => openCartridge(dir, target, game[1].id))
})

test('HOME-02 a controller-only bundle leaves the whole library available for personal games', t => {
  const { app, temp } = setup(t)
  const dir = app('--profile', 'minimal')
  const home = openHome(dir, target)
  assert.deepEqual(home.profiles.map(p => p.id), ['example.keys'])
  assert.deepEqual(home.games, [])
  assert.equal(home.game, undefined)
  const storage = openStorage(temp)
  try {
    const library = new GameLibrary(dir, target, storage, home)
    library.verifyBundled()
    assert.throws(() => openCartridge(dir, target))
    assert.equal(unused(storage, home, 'example.keys'), false)
    assert.equal(unused(storage, home, 'example.bench'), true)
    fs.cpSync(path.join(__dirname, '../vendor/contract/fixtures/Bench'), path.join(storage.cartridgeFolder(), 'Sample'),
      { recursive: true })
    library.refresh()
    assert.deepEqual(home.pendingGames.map(item => item.id), ['example.bench'])
    assert.throws(() => library.open('example.bench'))
    assert.equal(home.game, undefined)
  } finally {
    storage.close()
  }
})

test('BUILD-02 checkout profiles isolate even identical game IDs and preserve earlier selections', t => {
  const { cwd, app, build, temp } = setup(t)
  const doc = pair(cwd)
  const first = app(...selection)
  const ordinary = app()
  assert.equal(profileScope(ordinary, target), undefined)
  const base = dir => storageBase(dir, temp, false, profileScope(dir, target))
  const scope = profileScope(first, target)
  assert.equal(storageBase(first, temp, true, scope), temp)
  assert.ok(!fs.existsSync(path.join(cwd, '.local', 'profile-' + scope)))
  for (const invalid of ['', null, '..', 'a'.repeat(63), 'B'.repeat(64)]) {
    assert.throws(() => storageBase(first, temp, false, invalid))
  }
  const id = 'example.violet'
  const save = (dir, write) => {
    const store = openStorage(base(dir))
    try {
      const file = path.join(store.gameFolder(id), 'sample')
      if (write) fs.writeFileSync(file, write, { flag: 'wx' })
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    } finally {
      store.close()
    }
  }
  save(ordinary, 'ordinary')
  assert.equal(save(first), null)
  save(first, 'first')
  const page = path.join(cwd, 'violet export', 'Sample', 'index.html')
  fs.appendFileSync(page, '<p>Revised</p>')
  assert.equal(build(...selection).status, 1)
  assert.equal(save(first), 'first')
  doc.resources[0].files['index.html'] = digest(fs.readFileSync(page))
  fs.writeFileSync(path.join(cwd, 'pair.local.json'), JSON.stringify(doc))
  const second = app(...selection)
  assert.notEqual(profileScope(second, target), scope)
  assert.equal(save(second), null)
  save(second, 'second')
  assert.equal(save(app(...selection)), 'second')
  assert.equal(save(first), 'first')
  assert.equal(save(ordinary), 'ordinary')
  assert.equal(openHome(second, target).game.id, 'example.cobalt')
  const previous = path.join(cwd, 'out', 'unreviewed')
  fs.cpSync(path.join(second, '..', 'resources'), previous, { recursive: true })
  assert.equal(build('--bundle', 'unreviewed').status, 1)
  assert.equal(build(...selection, '--bundle', 'unreviewed').status, 1)
  assert.equal(build(...selection, '--orbit').status, 1)
  assert.equal(build('--profile', 'minimal', '--root', 'extra=violet export').status, 1)
  assert.equal(app(...selection), second)
})

test('CART-03 only offline games compatible with the host can open from a checkout profile', t => {
  const { cwd, app, build } = setup(t)
  const doc = pair(cwd)
  const manifest = path.join(cwd, 'violet export', 'Sample', 'cartridge.xml')
  const source = fs.readFileSync(manifest, 'utf8')
  function revise(text) {
    fs.writeFileSync(manifest, text)
    doc.resources[0].files['cartridge.xml'] = digest(text)
    fs.writeFileSync(path.join(cwd, 'pair.local.json'), JSON.stringify(doc))
  }
  revise(source.replace('type="web"', 'type="web" network="https"'))
  assert.equal(build(...selection).status, 1)
  revise(source.replace('</cartridge>', '<minimumTeleOSVersion>999</minimumTeleOSVersion></cartridge>'))
  const incompatible = app(...selection)
  assert.throws(() => openHome(incompatible, target), /Requires TeleOS 999/)
  assert.throws(() => openCartridge(incompatible, target, doc.resources[0].id), /Requires TeleOS 999/)
  const file = path.join(incompatible, '..', 'build.json')
  const invalid = JSON.parse(fs.readFileSync(file))
  invalid.profilePreview = '0'.repeat(64)
  const data = JSON.stringify(invalid)
  fs.writeFileSync(file, data)
  const folder = path.join(cwd, 'out', target + '-' + digest(data).slice(0, 16))
  fs.renameSync(path.dirname(file), folder)
  assert.throws(() => profileScope(path.join(folder, 'app'), target))
})

test('BUILD-02 preview choices require explicit source profiles and no device or account helpers', () => {
  for (const args of [['--profile'], ['--profile', 'official'], ['--profile', 'demo.json'],
    ['--profile', '../fork.local.json'], ['--profile', 'minimal', '--profile', 'minimal'], ['--root', 'x=folder'],
    ['--profile', 'minimal', '--root'], ['--profile', 'minimal', '--root', 'x=']]) {
    assert.throws(() => takeProfile(args))
  }
  for (const args of [['--play'], ['--storage', '--smoke'], ['--console', '--snapshot'],
    ['--console', '--channels', 'id'], ['--console', '--controllers', 'id'],
    ['--console', '--github-cli', 'file', 'folder']]) {
    const result = command(process.execPath, ['tools/run.cjs', '--profile', 'minimal', ...args])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Use --profile only/)
  }
})
