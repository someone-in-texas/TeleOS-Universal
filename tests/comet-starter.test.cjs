'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { Readable } = require('node:stream')
const { scratch } = require('../tools/scratch.cjs')
const { version } = require('../package.json')
const { testChannels } = require('./activate.cjs')
const { catalog } = require('../src/packages/catalog.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { publicTree } = require('../src/checks/public-source.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { setupStarter, removable, removeStarter } = require('../src/runtime/starter.cjs')
const { activateExport } = require('../src/runtime/public-install.cjs')
const { SoftwareUpdates } = require('../src/updates/software.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { ownedCopy, verifiedCopy } = require('../src/runtime/verified-copy.cjs')
const { replaceExport } = require('../src/runtime/replace-export.cjs')
const { previousCopy } = require('../src/runtime/recovery.cjs')
const { inspectPackage, receivePackage, inspectRepository, receiveRepository } = require('../src/updates/public-package.cjs')
const { cometStarter } = require('../src/updates/github.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { id, origin, pin, newest, unpack, reviewed } = require('../src/packages/comet.cjs')

const archive = fs.readFileSync(path.resolve(__dirname, '../reference/CometRun.tar'))
const pack = unpack(archive)
const sha = data => createHash('sha256').update(data).digest('hex')
const index = releases => Buffer.from(JSON.stringify({ format: 1, id, releases }))
const bytes = fs.readFileSync(path.resolve(__dirname, '../reference/gallery-v1/TeleOS-Shop.xml'))
const item = catalog(bytes).entries.find(row => row.expectedID === id)
const commit = pack.release.commit

test('only the exact bundled runtime inherits the starter save origin', () => {
  const runtime = new Map(pack.files)
  runtime.delete('LICENSE')
  runtime.delete('NOTICE')
  assert.equal(reviewed(runtime), true)
  assert.equal(reviewed(pack.files), false)
  const prior = fs.readFileSync(path.resolve(__dirname, 'fixtures/source-moves/destination.xml'))
  assert.equal(reviewed(new Map(runtime).set('cartridge.xml', prior)), false)
  assert.equal(reviewed(new Map(runtime).set('site/game.js', Buffer.from('changed'))), false)
  assert.equal(reviewed(new Map(runtime).set('site/extra.js', Buffer.alloc(0))), false)
  runtime.delete('site/game.js')
  assert.equal(reviewed(runtime), false)
})

function fixture(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'comet-'))
  const app = path.join(root, 'application', 'app')
  const base = path.join(root, 'storage')
  fs.mkdirSync(base)
  for (const [name, data] of pack.files) {
    const file = path.join(path.dirname(app), 'resources/Starter/CometRun', name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, data)
  }
  const storage = openStorage(base)
  const channels = testChannels()
  t.after(() => {
    storage.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const home = { starter: true, starterID: id, profiles: [], media: new Map(), games: [{ id }], bundledGames: [{ id }] }
  const library = () => {
    const result = new GameLibrary(app, 'linux-x64', storage, home)
    result.channels = channels
    return result
  }
  return { storage, home, app, library, games: storage.cartridgeFolder(),
    setup: options => setupStarter(app, storage, home, options) }
}

function updated() {
  const body = Buffer.from(archive)
  const offset = body.indexOf('<version>5.1.0</version>')
  assert.ok(offset > 0)
  body.write('<version>5.2.0</version>', offset)
  return { body, release: { ...pin.release, version: '5.2.0', sha256: sha(body) } }
}

// Stand in only for the transport. Exercise the real anonymous GitHub
// reader, repository IDs, immutable revision and bounded asset handoff.
function transport({ body, release }, { owner = 225304264, asset = 'release-assets.githubusercontent.com' } = {}) {
  const requests = []
  const slug = 'someone-in-texas/Comet-Run-for-TeleOS'
  const send = (options, resolve) => {
    requests.push(options)
    return {
      once() {},
      end() {
        const replies = [
          JSON.stringify({ owner: { id: owner }, id: 1514345102, full_name: slug, private: false,
            visibility: 'public', disabled: false, default_branch: 'main' }),
          JSON.stringify({ ref: 'refs/heads/main', object: { type: 'commit', sha: commit } }),
          index([pin.release, { ...release, version: '6.0.0', minimumTeleOSVersion: '3.1.0' }, release]),
          '', body
        ]
        const response = Readable.from([Buffer.from(replies[requests.length - 1])])
        const redirect = requests.length === 4
        response.complete = true
        response.statusCode = redirect ? 302 : 200
        response.headers = redirect ? { location: 'https://' + asset + '/file' } : {}
        resolve(response)
      }
    }
  }
  return { send, requests }
}

test('starter selects stable numeric versions and a verified, compatible public release on first install', async t => {
  const h = fixture(t)
  const newer = updated()
  const { send, requests } = transport(newer)
  assert.equal(await h.setup({ online: true, send }), true)
  assert.deepEqual(requests.map(r => r.hostname), ['api.github.com', 'api.github.com',
    'raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com'])
  const slug = '/someone-in-texas/Comet-Run-for-TeleOS'
  assert.equal(requests[2].path, slug + '/' + commit + '/installer.json')
  assert.equal(requests[3].path, slug + '/releases/download/v5.2.0/CometRun.tar')
  for (const request of requests) {
    assert.equal(request.protocol, 'https:')
    assert.equal(request.agent, false)
    assert.doesNotMatch(JSON.stringify(request.headers), /authorization|cookie/i)
  }
  const library = h.library()
  assert.equal(library.open(id).metadata.version, '5.2.0')
  assert.equal(library.open(id).reviewedStarter, undefined)
  assert.equal(await h.setup({ online: true, send }), false)
  assert.equal(requests.length, 5)
  assert.deepEqual(inventory(library).items.map(item => item.source), [origin.source])
  const choose = (...versions) => newest(index(versions.map(version => ({ ...pin.release, version }))), '3.0.1')
  assert.equal(choose('5.9.9', '5.10.0', '4.0.1').version, '5.10.0')
  assert.equal(choose('5.1.0', '5.0.0', '4.1.0'), undefined)
  assert.throws(() => choose('5.0.1', '5.0.1'))
  assert.throws(() => choose('5.0.1-rc.1'))
})

test('move an installed starter to a new verified version with an independent update', async t => {
  // Start in a prepared library, then go through the Settings review and
  // registration exchange. First-run release selection is already complete.
  const h = fixture(t)
  await h.setup()
  const library = h.library()
  assert.equal(library.open(id).reviewedStarter, true)
  const { body, release } = updated()
  const { files } = unpack(body, release)
  files.set('README.md', Buffer.from('Release'))
  files.set('scripts/tool.py', Buffer.from('External tool'))
  const index = publicTree(files)
  const manifest = files.get('cartridge.xml')
  const revision = { ...origin, commit: 'e'.repeat(40) }
  const current = { ...revision, ...releaseInfo('game', manifest) }
  const software = new SoftwareUpdates(library, {
    version, changed() {}, allowed: () => true,
    repository: () => ({ select: () => revision, inspect: () => current })
  })
  const original = software.items.find(item => item.id === id)
  assert.ok(original && software.scan.owned(original))
  assert.ok(await software.approve(software.review(false, original)))
  const shared = software.shared(original)
  assert.equal(shared.expected.version, '5.2.0')
  const signal = new AbortController().signal
  const options = { shared, signal, active: () => true, reader: async () => ({
    revision, head: revision, index: () => index, recheck() {},
    file: (name, limit) => index.verify(name, files.get(name), limit), gameFile: name => files.get(name)
  }) }
  const target = await ownedCopy(library, software.scan, original, shared, signal)
  const item = { kind: 'game', source: origin.source }
  const plan = await inspectRepository(item, options)
  const event = { ...item, hostVersion: version, shared, release: plan.release }
  const data = await receiveRepository(item, plan, options)
  let approvals = 0
  const result = await replaceExport(data, event, undefined, target, {
    library, signal, active: () => true, verify: async () => true, confirm: () => ++approvals === 1
  })
  assert.equal(approvals, 1)
  assert.equal(result.version, '5.2.0')
  const again = h.library()
  const view = again.open(id)
  assert.equal(view.metadata.version, '5.2.0')
  assert.equal(view.reviewedStarter, undefined)
  await verifiedCopy(again, result, signal)
  const upgraded = inventory(again).items.find(item => item.id === id)
  assert.equal(upgraded.previous, '5.1.0')
  const backup = previousCopy(again, upgraded)
  assert.deepEqual(fs.readFileSync(path.join(backup, 'cartridge.xml')), pack.files.get('cartridge.xml'))
  assert.equal(await h.setup(), false)
  removeStarter(again, removable(again))
  assert.equal(h.library().home.games.length, 0)
  assert.equal(await h.setup(), false)
})

test('unavailable, transferred, redirected or damaged public packages never displace the offline copy', async t => {
  const h = fixture(t)
  const target = updated()
  for (const config of [{ owner: 71 }, { asset: 'example.org' }]) {
    const bad = transport(target, config)
    await assert.rejects(cometStarter(version, bad.send))
    assert.equal(bad.requests.length, config.owner ? 1 : 4)
  }
  target.body[516] ^= 1
  const { send, requests } = transport(target)
  assert.equal(await h.setup({ online: true, send }), true)
  assert.equal(requests.length, 5)
  const library = h.library()
  assert.equal(library.open(id).metadata.version, '5.1.0')
  assert.equal(library.open(id).reviewedStarter, true)
  assert.equal(library.includesGame(id), false)
  assert.equal(library.manifest(id), path.join(h.games, id, 'cartridge.xml'))
  assert.equal(sha(fs.readFileSync(path.join(h.games, id, 'cover.jpg'))), pin.files['cover.jpg'])
  fs.appendFileSync(path.join(h.games, id, 'site/game.js'), 'custom')
  assert.throws(() => library.open(id))
  library.refresh()
  assert.deepEqual(h.home.games, [])
  assert.equal(await h.setup(), false)
})

test('reject tar links, prefix fields, path aliases, duplicate records and broken checksums', () => {
  assert.equal(pack.files.size, 115)
  assert.deepEqual(Object.fromEntries(Array.from(pack.files, ([name, data]) => [name, sha(data)])), pin.files)
  for (const [offset, change] of [[0, '../bad'], [0, 'NOTICE'], [156, '2'], [156, '1'],
    [345, 'Elsewhere'], [124, '77777777777'], [257, 'other'], [100, '0000777']]) {
    const data = Buffer.from(archive)
    data.write(change, offset)
    data.fill(32, 148, 156)
    const sum = data.subarray(0, 512).reduce((n, byte) => n + byte, 0)
    data.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
    assert.throws(() => unpack(data, { ...pin.release, sha256: sha(data) }))
  }
})

test('only a new official player library receives a starter, preserve colliding personal projects', async t => {
  const h = fixture(t)
  const probe = transport(updated())
  await setupStarter(h.app, h.storage, { ...h.home, profilePreview: 'fork' }, { online: true, ...probe })
  await setupStarter(h.app, h.storage, { ...h.home, starter: false }, { online: true, ...probe })
  assert.equal(h.storage.values.cometRunSetup, undefined)
  const folder = path.join(h.games, 'My Copy')
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'cartridge.xml'), pack.files.get('cartridge.xml'))
  assert.equal(await h.setup({ online: true, ...probe }), false)
  assert.deepEqual(probe.requests, [])
  assert.equal(fs.existsSync(path.join(h.games, id)), false)
  assert.deepEqual(fs.readFileSync(path.join(folder, 'cartridge.xml')), pack.files.get('cartridge.xml'))
})

test('move a safe old project for review, keep duplicates, aliases and Git checkouts intact', async t => {
  const h = fixture(t)
  const legacy = path.join(path.dirname(h.games), 'Cartridges')
  const example = (name, key) => {
    const target = path.join(legacy, name)
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'cartridge.xml'), '<cartridge schema="1" id="demo.' + key +
      '"><title>Drive</title><runtime type="web"/></cartridge>')
    fs.writeFileSync(path.join(target, 'index.html'), 'Demo')
    return target
  }
  const loose = example('Racing', 'loose')
  const occupied = example('Sample', 'occupied')
  const git = example('Source', 'git')
  fs.mkdirSync(path.join(git, '.git'))
  fs.mkdirSync(path.join(h.games, 'sample'))
  const link = path.join(legacy, 'Alias')
  fs.symlinkSync(git, link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal(await h.setup(), true)
  assert.ok(!fs.existsSync(loose) && fs.existsSync(occupied) && fs.existsSync(git))
  assert.equal(fs.lstatSync(link).isSymbolicLink(), true)
  assert.equal(fs.readFileSync(path.join(h.games, 'Racing/index.html'), 'utf8'), 'Demo')
  const library = h.library()
  assert.deepEqual(library.home.games.map(game => game.id), [id])
  assert.equal(library.home.pendingGames.length, 1)
})

test('remove once, reinstall via the actual Gallery listing, reopen, remove and restore again', async t => {
  const h = fixture(t)
  assert.equal(item.commit, commit)
  assert.equal(item.subdirectory, undefined)
  assert.equal(sha(bytes), seed.manifest)
  assert.equal(await h.setup(), true)
  const library = h.library()
  const location = path.join(h.games, id)
  const review = removable(library)
  const backup = removeStarter(library, review)
  assert.ok(fs.existsSync(path.join(backup, 'site/game.js')))
  library.refresh()
  assert.equal(library.home.games.length, 0)
  assert.throws(() => removeStarter(library, review))
  const probe = transport(updated())
  assert.equal(await h.setup({ online: true, send: probe.send }), false)
  assert.deepEqual(probe.requests, [])
  const files = new Map(pack.files)
  files.set('scripts/tool.py', Buffer.from('Not a runtime file'))
  files.set('Tests/input.test.cjs', Buffer.from('Not a runtime file'))
  files.set('docs/images/comet-canyon.jpg', Buffer.from('Listing artwork'))
  const index = publicTree(files)
  const options = { signal: new AbortController().signal, active: () => true,
    reader: async () => ({
      revision: { ...origin, commit }, file: (name, limit) => index.verify(name, files.get(name), limit),
      gameFile: name => files.get(name), index: () => index, recheck() {}
    }) }
  const revision = { ...seed, policy: 'version' }
  for (let run = 0; run < 2; run++) {
    const plan = await inspectPackage(item, options)
    assert.equal(plan.count, pack.files.size)
    const response = await receivePackage(item, plan, options)
    const event = { revision, listing: item.id, bytes, release: plan.release, hostVersion: version }
    const receipt = await activateExport(response, event, {
      library, active: () => true, signal: options.signal, verify: async () => true, confirm: () => true
    })
    assert.equal(receipt.commit, commit)
    assert.equal(receipt.source, origin.source)
    assert.ok(!fs.existsSync(path.join(location, 'scripts')))
    assert.ok(!fs.existsSync(path.join(location, 'Tests')))
    assert.ok(!fs.existsSync(path.join(location, 'docs')))
    const reopened = h.library()
    assert.deepEqual(reopened.home.games.map(game => game.id), [id])
    assert.equal(reopened.open(id).reviewedStarter, true)
    assert.equal(reopened.open(id).saves.slots, 6)
    assert.equal(await h.setup(), false)
    removeStarter(reopened, removable(reopened))
    assert.ok(!receipts(h.storage).has(id) && !reopened.copies.records().has(id))
    library.refresh()
    assert.deepEqual(library.home.games, [])
  }
  for (const patch of [{ repository: 'https://github.com/example/lookalike' }, { identity: { ...item.identity, owner: '41' } }]) {
    const fake = { ...item, ...patch }
    const reader = async () => ({ ...await options.reader(),
      revision: { ...origin, source: fake.repository, ...fake.identity, commit } })
    await assert.rejects(inspectPackage(fake, { ...options, reader }))
  }
})

test('a failed removal preserves the existing game, registration, unrelated settings and saves', async t => {
  const h = fixture(t)
  h.storage.values.personalNote = 'synthetic'
  assert.equal(await h.setup(), true)
  const library = h.library()
  const before = structuredClone(h.storage.values)
  const approval = removable(library)
  const storage = { ...h.storage, write() { throw new Error('Full disk') } }
  assert.throws(() => removeStarter({ ...library, storage }, approval), /Full disk/)
  library.refresh()
  assert.deepEqual(h.storage.values, before)
  assert.equal(library.open(id).reviewedStarter, true)
})

test('ignore a linked legacy library, keep a renamed game, honor manual removal without reinstalling', async t => {
  const h = fixture(t)
  const link = path.join(path.dirname(h.games), 'Cartridges')
  const elsewhere = path.join(path.dirname(h.games), 'Personal')
  fs.mkdirSync(elsewhere)
  fs.symlinkSync(elsewhere, link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal(await h.setup(), true)
  assert.deepEqual(fs.readdirSync(elsewhere), [])
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  const { copies } = h.library()
  const renamed = path.join(h.games, 'Renamed')
  fs.renameSync(path.join(h.games, id), renamed)
  assert.equal(await h.setup(), false)
  assert.ok(copies.records().has(id))
  fs.renameSync(renamed, path.join(elsewhere, 'Removed'))
  const probe = transport(updated())
  assert.equal(await h.setup({ online: true, ...probe }), false)
  assert.equal(await h.setup({ online: true, ...probe }), false)
  assert.deepEqual(probe.requests, [])
  assert.ok(!copies.records().has(id) && !fs.existsSync(path.join(h.games, id)))
  assert.ok(fs.existsSync(path.join(elsewhere, 'Removed', 'site/game.js')))
})

test('migrate the original game into recovery without granting a changed copy the reserved ID', async t => {
  const h = fixture(t)
  const old = path.join(path.dirname(h.games), 'Cartridges')
  const previous = path.join(old, 'CometRun')
  fs.cpSync(path.resolve(__dirname, '../reference/mac/bundle/Cartridges/CometRun'), previous, { recursive: true })
  const before = fs.readFileSync(path.join(previous, 'cartridge.xml'))
  assert.equal(await h.setup(), true)
  assert.equal(fs.existsSync(old), false)
  const recovered = fs.readdirSync(h.games).find(name => name.startsWith('.Game-Recovery-'))
  assert.deepEqual(fs.readFileSync(path.join(h.games, recovered, 'CometRun/cartridge.xml')), before)
  const { project } = require('../src/packages/project.cjs')
  const { registration } = require('../src/runtime/local-games.cjs')
  const copy = path.join(h.games, id)
  assert.equal(registration(project(copy)).id, id)
  fs.appendFileSync(path.join(copy, 'site/game.js'), ' ')
  assert.throws(() => registration(project(copy)), /different reviewed package/)
})
