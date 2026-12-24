'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { snapshot, loadProject } = require('../src/runtime/shop-project.cjs')
const { registrations, serialize, shopKey } = require('../src/packages/subscription.cjs')
const { gallerySeed, localOffer } = require('../src/runtime/shops.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { scratch } = require('../tools/scratch.cjs')

const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')
const filename = 'TeleOS-Shop.xml'
const initial = fs.readFileSync(path.join(fixtures, filename), 'utf8')
const hash = data => createHash('sha256').update(data).digest('hex')

function example(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'shop-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const folder = path.join(root, 'Sample Shop')
  const manifest = path.join(folder, filename)
  const library = path.join(root, 'console')
  fs.cpSync(fixtures, folder, { recursive: true })
  const write = text => fs.writeFileSync(manifest, text)
  const options = { library, value: folder }
  function read(previous, reopen) { return snapshot({ ...options, previous, reopen }) }
  return { root, library, folder, manifest, options, write, read }
}

test('SHOP-10 accept a folder or its exact file, keep the accepted XML and read live local media', async t => {
  const { folder, library, options, manifest, read, write } = example(t)
  const logo = path.join(folder, 'test.png')
  const bytes = encode({ width: 1, height: 1, rgba: Buffer.from([30, 80, 100, 255]) })
  fs.writeFileSync(logo, bytes)
  write(initial.replace('<collection', '<theme><logo>test.png</logo></theme><collection'))
  const result = await loadProject({ library, value: manifest })
  assert.deepEqual(result, read())
  const { shop, media, record, fingerprint } = result
  assert.equal(shop.key, hash('local/' + folder.normalize()))
  assert.equal(shop.channel, 'local')
  assert.equal(gallerySeed(shop), undefined)
  assert.equal(localOffer(shop, shop.items['example.bench']), false)
  assert.equal(JSON.stringify(shop).includes(folder), false)
  assert.deepEqual(media.get(shop.art.logo), bytes)
  const text = serialize([record])
  assert.equal(text.includes(bytes.toString('base64')), false)
  assert.deepEqual(registrations(text, library), [record])
  write('<editing>')
  assert.throws(() => read(record))
  assert.equal(read(record, true).shop.saved, true)
  fs.unlinkSync(manifest)
  assert.equal(read(record, true).fingerprint, fingerprint)
  fs.writeFileSync(logo, encode({ width: 1, height: 1, rgba: Buffer.from([15, 30, 20, 255]) }))
  assert.notEqual(read(record, true).fingerprint, fingerprint)
  fs.unlinkSync(logo)
  await assert.rejects(loadProject({ ...options, previous: record, reopen: true }), /Review/)
  fs.symlinkSync(path.join(folder, 'Bench/cartridge.xml'), logo)
  assert.throws(() => read(record, true))
})

test('SHOP-10 same-ID projects have independent local keys and never acquire an included source', t => {
  const first = example(t), second = example(t)
  for (const fixture of [first, second]) fixture.write(initial.replace('example.signal-shop', 'org.teleos.game-gallery'))
  const a = first.read(), b = second.read()
  assert.equal(a.shop.id, b.shop.id)
  assert.notEqual(a.shop.key, b.shop.key)
  assert.equal(gallerySeed(a.shop), undefined)
  assert.equal(a.shop.key, shopKey(first.folder))
  assert.throws(() => second.read(a.record))
  assert.deepEqual(registrations(serialize([a.record, b.record]), first.library), [a.record, b.record])
  assert.throws(() => registrations(serialize([a.record, a.record]), first.library))
  assert.throws(() => snapshot({ ...first.options, library: first.root }))
  assert.throws(() => snapshot({ ...first.options, library: path.join(first.folder, 'data') }))
})

test('SHOP-10 version, commit and release policies preserve the selected channel and accepted edition', t => {
  const { read, write } = example(t)
  const before = read().record
  for (const version of ['1', '1.0.0+new', '1.0.0-beta', '0.9']) {
    write(initial.replace('1.0.0', version))
    assert.throws(() => read(before), /later version/)
  }
  write(initial.replace('1.0.0', '2').replace('signal-shop', 'other-shop'))
  assert.throws(() => read(before), /identity/)
  write(initial.replace('1.0.0', '2'))
  assert.equal(read(before).shop.version, '2')
  const policy = value => initial.replace('<description>', '<updatePolicy>' + value + '</updatePolicy><description>')
  write(policy('release'))
  assert.throws(() => read())
  write(policy('commit'))
  assert.throws(() => read(before), /identity/)
  const commit = read().record
  write(policy('commit').replace('Signal Shop', 'Signal Lab'))
  assert.equal(read(commit).shop.name, 'Signal Lab')
})

test('SHOP-10 preserve bindings for removed listings, previously named sources and unverified remote pins', t => {
  const { read, write } = example(t)
  const a = 'a'.repeat(40), b = 'b'.repeat(40)
  function listing(version, { id, pin, project = 'orbit', kind = 'cartridge' } = {}) {
    const entry = '<' + kind + (id ? ' id="' + id + '"' : '') + '><repository>https://github.com/example/' +
      project + '</repository>' + (pin ? '<commit>' + pin + '</commit>' : '') + '</' + kind + '>'
    const text = initial.slice(0, initial.indexOf('<collection')).replace('1.0.0', version)
    write(text + (project ? '<collection name="Shelf">' + entry + '</collection>' : '') + '</shop>')
  }
  const id = 'example.orbit'
  listing('1', { id, pin: a })
  const start = read().record
  listing('2', { project: null })
  const removed = read(start).record
  assert.deepEqual(removed.history, start.history)
  listing('3', { id, pin: b })
  assert.throws(() => read(removed), /pin/)
  listing('3', { id, project: 'different' })
  assert.throws(() => read(removed), /already used/)
  listing('3', { id: 'example.other' })
  assert.throws(() => read(removed), /identity/)
  listing('3', { id, kind: 'controller' })
  assert.throws(() => read(removed), /identity/)
  listing('3', { pin: a })
  const result = read(removed)
  assert.equal(result.shop.items[id].packageID, id)
  assert.deepEqual(result.record.history, start.history)
})

test('SHOP-10 reject corrupt registrations, inconsistent metadata and unsafe or oversized history', t => {
  const { read, library, folder } = example(t)
  const { record } = read()
  const text = serialize([record])
  assert.deepEqual(registrations(null, library), [])
  assert.throws(() => registrations(text.replace('Sample Shop', 'Other Shop'), library))
  assert.throws(() => registrations(text.replace('"version":1', '"version":0'), library))
  assert.throws(() => serialize(Array(25).fill(record)))
  const row = record.history[0]
  const histories = [
    [], [row, row], [[row[0], 'system', null, null]], [[row[0], 'game', null, null], record.history[1]],
    [[row[0], 'game', 'example.other', null], record.history[1]],
    [...record.history, [hash('extra'), 'game', row[2], null]],
    [...record.history, [hash('extra'), 'game', 'example.extra', '0'.repeat(40)]],
    Array(4097).fill(row)
  ]
  for (const change of [
    { folder: path.join(folder, '..', 'console') }, { folder: 'relative' }, { folder: library },
    { manifest: hash('elsewhere') }, { xml: record.xml + '=' }, ...histories.map(history => ({ history }))
  ]) assert.throws(() => registrations(serialize([{ ...record, ...change }]), library))
})

test('SHOP-10 cancel pending reads and refuse links in selected resources', async t => {
  const { folder, options, read } = example(t)
  const controller = new AbortController()
  const job = loadProject(options, controller.signal)
  controller.abort()
  await assert.rejects(job, /Review/)
  await assert.rejects(loadProject(options, controller.signal), /Review/)
  const first = read()
  const source = path.join(folder, 'Bench/site/index.html')
  fs.appendFileSync(source, 'changed')
  assert.notEqual(read(first.record).fingerprint, first.fingerprint)
  fs.unlinkSync(source)
  fs.symlinkSync(path.join(folder, 'Bench/site/log.html'), source)
  assert.throws(() => read(first.record, true))
})
