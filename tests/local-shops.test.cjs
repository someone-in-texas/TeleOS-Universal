'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { snapshot, loadProject } = require('../src/runtime/shop-project.cjs')
const { personalOffer } = require('../src/runtime/shops.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { resources, origin } = require('../src/console/protocol.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { scratch } = require('../tools/scratch.cjs')

function fixture(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'subscriptions-'))
  const logo = encode({ width: 1, height: 1, rgba: Buffer.from([10, 50, 30, 255]) })
  function project(label) {
    const folder = fs.mkdtempSync(path.join(base, 'Project '))
    const file = path.join(folder, 'TeleOS-Shop.xml')
    const art = path.join(folder, 'Cover.png')
    const write = (version = 1) => fs.writeFileSync(file,
      '<shop format="1"><name>' + label + '</name><id>example.same</id><version>' + version + '</version>' +
      '<description>Local</description><publisher>Example</publisher><theme><logo>Cover.png</logo></theme></shop>')
    write()
    fs.writeFileSync(art, logo)
    return { folder, file, write, art }
  }
  const included = { channel: 'included', id: 'example.same' }
  const sample = { channel: 'example' }
  const storage = openStorage(base)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const home = () => ({ shops: [included, sample], media: new Map() })
  const open = async (load = async request => snapshot(request)) => {
    const value = home()
    const library = new LocalShops(value, storage, load)
    await library.open()
    return { library, home: value }
  }
  return { base, storage, open, project, included, sample, logo }
}

const valid = () => true
async function add(library, file) {
  const review = await library.prepare('add', file)
  await library.approve(review, valid)
  return review
}

async function packages(t, load) {
  const { base, open, logo } = fixture(t)
  const folder = path.join(base, 'Project')
  fs.cpSync(path.resolve(__dirname, '../vendor/contract/fixtures'), folder, { recursive: true })
  const art = path.join(folder, 'Cover.png')
  fs.writeFileSync(art, logo)
  const file = path.join(folder, 'TeleOS-Shop.xml')
  const xml = fs.readFileSync(file, 'utf8').replace('<collection', '<theme><logo>Cover.png</logo></theme><collection')
  fs.writeFileSync(file, xml)
  const { library, home } = await open(load)
  await add(library, file)
  const shop = home.shops[1]
  return { home, shop, library, file, folder, art, logo, open, game: shop.items['example.bench'],
    pad: shop.items['example.test-pad'] }
}

test('SHOP-15 local shop validation does not load public catalog or desktop services', () => {
  const dependencies = new Set([require.cache[require.resolve('../src/runtime/shop-project.cjs')]])
  for (const unit of dependencies) {
    for (const child of unit.children) dependencies.add(child)
  }
  const src = path.resolve(__dirname, '../src')
  const files = [...dependencies].map(unit => path.relative(src, unit.filename).split(path.sep).join('/'))
  assert.ok(files.includes('packages/shop.cjs'))
  assert.deepEqual(files.filter(file => /^(host|console|updates)\//.test(file)), [])
})

test('SHOP-15 present the same local catalog after a fresh worker starts and the source reopens', async t => {
  const { base, project } = fixture(t)
  const { folder, file, art } = project('Lantern')
  const library = path.join(base, 'Library')
  fs.mkdirSync(library)
  const initial = snapshot({ library, value: file })
  const reopen = { library, value: folder, previous: initial.record, reopen: true }
  assert.deepEqual(await loadProject(reopen), initial)
  fs.writeFileSync(art, 'unreadable artwork')
  await assert.rejects(loadProject(reopen))
})

test('SHOP-15 validate the live listing and its presentation again at activation, including a late edit', async t => {
  const { library, shop, game, pad, folder, art, logo, file } = await packages(t, loadProject)
  const live = await library.check(shop, undefined, game)
  assert.equal(live.folder, path.join(folder, 'Bench'))
  assert.ok(live.verify())
  assert.ok(Object.isFrozen(live))
  fs.writeFileSync(art, 'edited')
  assert.throws(live.verify)
  await assert.rejects(library.check(shop, undefined, game))
  fs.writeFileSync(art, logo)
  const next = await library.check(shop, undefined, pad)
  assert.equal(next.folder, path.join(folder, 'Pad'))
  fs.appendFileSync(file, ' ')
  assert.throws(next.verify)
  await assert.rejects(library.check(shop, undefined, pad))
})

test('SHOP-15 approvals are private to one live listing and expire with cancellation, refresh or removal', async t => {
  const { library, home, shop, game, file, open } = await packages(t)
  await assert.rejects(library.check({ ...shop }, undefined, game))
  await assert.rejects(library.check(shop, undefined, { ...game }))
  const controller = new AbortController()
  const live = await library.check(shop, controller.signal, game)
  controller.abort()
  assert.throws(live.verify)
  const again = await library.check(shop, undefined, game)
  await library.approve(await library.prepare('refresh', shop.key), valid)
  assert.throws(again.verify)
  await assert.rejects(library.check(shop, undefined, game))
  const replacement = home.shops[1]
  const accepted = await library.check(replacement, undefined, replacement.items[game.id])
  fs.appendFileSync(file, ' ')
  const restored = await open()
  const archived = restored.home.shops[1]
  assert.ok(archived.saved)
  assert.match(personalOffer(archived, archived.items[game.id]).reason, /Refresh/)
  await assert.rejects(restored.library.check(archived, undefined, archived.items[game.id]))
  fs.truncateSync(file, fs.statSync(file).size - 1)
  const current = await library.check(replacement, undefined, replacement.items[game.id])
  await library.approve(await library.prepare('remove', replacement.key), valid)
  assert.throws(accepted.verify)
  assert.throws(current.verify)
})

test('CART-03 allow compatible local games to disclose HTTPS and keep controller mappings offline', async t => {
  const { game, pad, shop } = await packages(t)
  const offer = (item, changes = {}) => {
    const next = { ...item, ...changes }
    return personalOffer({ ...shop, items: { [next.id]: next } }, next)
  }
  for (const item of [game, pad]) {
    assert.equal(offer(item).reason, '')
    assert.equal(offer(item, { details: { ...item.details, minimum: '0.0.0+one' } }).reason, '')
    assert.match(offer(item, { details: { ...item.details, minimum: '99.0' } }).reason, /Requires/)
    const network = mode => offer(item, { details: { ...item.details, network: mode } }).reason
    assert.match(network('http'), /network/)
    if (item === game) assert.equal(network('https'), '')
    else assert.match(network('https'), /network/)
    assert.equal(personalOffer(shop, { ...item }), undefined)
    for (const change of [{ packageID: 'unknown' }, { folder: '../Bench' }, { kind: 'system' },
      { access: { url: 'https://example.org' } }, { repository: 'https://github.com/example/repository' }]) {
      assert.equal(offer(item, change), undefined)
    }
  }
})

test('SHOP-10 publish personal catalogs between the included and sample shops and retire unused media', async t => {
  const { project, open, included, sample, storage } = fixture(t)
  const first = project('First'), second = project('Second')
  const { home, library } = await open()
  const assets = resources(home.media)
  const a = await add(library, first.file)
  assert.equal(a.duplicate, true)
  const logo = origin + home.shops[1].art.logo
  assert.equal(assets.serve(new Request(logo)).status, 200)
  assert.equal(home.media.size, 1)
  await assert.rejects(library.prepare('add', first.folder))
  const b = await add(library, second.folder)
  assert.notEqual(a.key, b.key)
  assert.equal(home.localShops.count, 3)
  assert.deepEqual(home.shops.map(s => s.name ?? s.channel), ['included', 'First', 'Second', 'example'])
  assert.ok(!JSON.stringify(home).includes(first.folder))
  assert.ok(!JSON.stringify(storage.values).includes(second.folder))
  const remove = await library.prepare('remove', a.key)
  await library.approve(remove, valid)
  assert.equal(home.media.size, 1)
  assert.equal(home.localShops.descriptors[0].key, b.key)
  await library.approve(await library.prepare('remove', b.key), valid)
  assert.deepEqual(home.shops, [included, sample])
  assert.equal(assets.serve(new Request(logo)).status, 403)
  assert.ok(fs.existsSync(first.file) && fs.existsSync(second.file))
  assert.equal((await open()).home.localShops.descriptors.length, 0)
})

test('SHOP-10 byte, focus, persistence and stale approval failures preserve the active edition', async t => {
  const { project, open, storage, logo } = fixture(t)
  const { home, library } = await open()
  const item = project('One')
  const preview = await library.prepare('add', item.file)
  assert.ok(Object.isFrozen(preview))
  await assert.rejects(library.approve({ ...preview }, valid))
  await assert.rejects(library.approve(preview, () => false))
  await assert.rejects(library.approve(preview, valid))
  assert.equal(home.shops.length, 2)
  const first = await add(library, item.file)
  const stored = storage.shops().current()
  const before = home.shops[1]
  item.write(2)
  const changed = await library.prepare('refresh', first.key)
  fs.writeFileSync(item.art, encode({ width: 1, height: 1, rgba: Buffer.from([20, 0, 40, 255]) }))
  await assert.rejects(library.approve(changed, valid))
  fs.writeFileSync(item.art, logo)
  await assert.rejects(library.approve(changed, valid))
  assert.equal(before, home.shops[1])
  assert.equal(storage.shops().current(), stored)
  const aborted = await library.prepare('refresh', first.key)
  const confirming = library.approve(aborted, valid)
  library.cancel()
  await assert.rejects(confirming)
  let calls = 0
  await assert.rejects(library.approve(await library.prepare('refresh', first.key), () => ++calls === 1))
  assert.equal(before, home.shops[1])
  await library.approve(await library.prepare('refresh', first.key), valid)
  assert.equal(home.shops[1].version, '2')
  const next = await library.prepare('remove', first.key)
  storage.shops().write(stored)
  await assert.rejects(library.approve(next, valid))
  assert.equal(home.shops[1].version, '2')
  assert.equal(storage.shops().current(), stored)
})

test('SHOP-10 reopen last accepted text, retain unavailable records and support recovery or offline removal', async t => {
  const { project, open, logo } = fixture(t)
  const item = project('Two')
  const record = await add((await open()).library, item.file)
  item.write(2)
  const edited = (await open()).home
  assert.equal(edited.shops[1].version, '1')
  assert.equal(edited.localShops.descriptors[0].saved, true)
  fs.unlinkSync(item.art)
  const { home, library } = await open()
  assert.equal(home.shops.length, 2)
  assert.equal(home.localShops.descriptors[0].available, false)
  fs.writeFileSync(item.art, logo)
  await library.approve(await library.prepare('refresh', record.key), valid)
  assert.equal(home.shops[1].version, '2')
  fs.renameSync(item.folder, item.folder + ' Moved')
  const again = await open()
  await again.library.approve(await again.library.prepare('remove', record.key), valid)
  assert.equal(again.home.localShops.descriptors.length, 0)
})

test('SHOP-10 limit personal and included subscriptions to 24 and preserve a damaged registry', async t => {
  const { project, open, included, sample, storage } = fixture(t)
  const { home, library } = await open()
  for (let i = 0; i < 23; i++) await add(library, project('Shop ' + i).file)
  assert.equal(home.localShops.canAdd, false)
  assert.equal(home.shops.length, 25)
  await assert.rejects(library.prepare('add', project('Full').file))
  assert.equal((await open()).home.localShops.count, 24)
  storage.shops().write('unknown')
  const blocked = await open()
  assert.deepEqual(blocked.home.shops, [included, sample])
  assert.equal(blocked.home.localShops.blocked, true)
  await assert.rejects(blocked.library.prepare('add', project('Rejected').file))
  assert.equal(storage.shops().current(), 'unknown')
})

test('SHOP-15 recheck live media bytes on a volume with coarse timestamps', async t => {
  require('./coarse-clock.cjs').coarseClock(t)
  const { library, shop, game, art } = await packages(t)
  const current = await library.check(shop, undefined, game)
  const bytes = fs.readFileSync(art)
  bytes[bytes.length - 1] ^= 1
  fs.writeFileSync(art, bytes)
  assert.throws(current.verify)
})
