'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { effects, original, timestamp } = require('../src/photos/format.cjs')
const { inspect } = require('../src/photos/png.cjs')
const { encode, decode } = require('../src/photos/pixels.cjs')
const { render } = require('../src/photos/filters.cjs')
const { PhotoStore } = require('../src/photos/store.cjs')
const { Photos } = require('../src/photos/worker.cjs')

const origin = { title: 'TeleOS', source: 'TeleOS', screen: 'Home', version: '0.0.0' }
const version = '0.0.0'
const input = {
  width: 112, height: 56,
  rgba: Buffer.from(Array.from({ length: 112 * 56 * 4 }, (_, i) => i % 4 === 3 ? 255 : Math.floor(i / 7) % 256))
}
const bytes = encode(input)

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(scratch().temp, 'photos-'))
  const storage = openStorage(dir)
  t.after(() => {
    storage.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return storage
}

test('PHOTO-02 join only an owned reader toolbar and page of matching width, in order', async t => {
  const storage = fixture(t)
  const photos = new Photos(storage)
  const header = encode({ width: input.width, height: 3, rgba: Buffer.alloc(input.width * 12, 255) })
  const args = { bytes, header, version, origin, at: 1770000000000, offset: 0 }
  try {
    await assert.rejects(photos.request('capture', args))
    args.origin = { ...origin, screen: 'Developer Log' }
    await assert.rejects(photos.request('capture', { ...args,
      header: encode({ width: 1, height: 1, rgba: Buffer.alloc(4) }) }))
    const meta = await photos.request('capture', args)
    assert.equal(meta.width, input.width)
    assert.equal(meta.height, input.height + 3)
    const photo = fs.readdirSync(storage.photoFolder()).find(name => name.endsWith('.png'))
    const image = decode(inspect(fs.readFileSync(path.join(storage.photoFolder(), photo))))
    const offset = input.width * 12
    assert.deepEqual(image.rgba.subarray(0, offset), Buffer.alloc(offset, 255))
    assert.deepEqual(image.rgba.subarray(offset), input.rgba)
  } finally { await photos.close() }
})

test('PHOTO-05 eight distinct filters, stable previews, no source or alpha changes', () => {
  const seed = Buffer.from(input.rgba)
  const outputs = new Set()
  for (const effect of effects) {
    const image = render(input, effect)
    assert.deepEqual(image, render(input, effect))
    for (let i = 3; i < seed.length; i += 4) assert.equal(image.rgba[i], seed[i])
    if (effect === 'B&W') {
      for (let i = 0; i < seed.length; i += 4) {
        assert.equal(image.rgba[i], image.rgba[i + 1])
        assert.equal(image.rgba[i], image.rgba[i + 2])
      }
    }
    outputs.add(encode(image).toString('base64'))
  }
  assert.equal(outputs.size, 9)
  assert.throws(() => render(input, 'unrecognized'))
  assert.deepEqual(input.rgba, seed)
})

test('atomic publication preserves earlier files and refuses replacement or changed sources', t => {
  const storage = fixture(t)
  const folder = storage.photoFolder()
  const store = new PhotoStore(folder)
  const meta = original(origin, version, input.width, input.height)
  const name = timestamp(meta).slice(0, 19).replaceAll(':', '-') + ' ' + meta.id + '.png'
  const first = path.join(folder, name)
  fs.writeFileSync(first, 'prior file')
  assert.throws(() => store.write(bytes, meta))
  assert.equal(fs.readFileSync(first, 'utf8'), 'prior file')
  assert.deepEqual(fs.readdirSync(folder).sort(), [name, 'owner'].sort())
  fs.unlinkSync(first)
  store.write(bytes, meta)
  const before = fs.readFileSync(first)
  assert.deepEqual(inspect(before).metadata, meta)
  assert.deepEqual(decode(inspect(before)), input)
  const copy = store.copy(meta.id, 'Pixel')
  const nested = store.copy(copy.id, 'Sepia')
  assert.equal(nested.parentID, copy.id)
  assert.equal(nested.originalID, meta.id)
  assert.deepEqual(fs.readFileSync(first), before)
  const thumbnail = decode(inspect(store.preview(nested.id, 'Twilight', 64), false))
  assert.equal(thumbnail.width, 64)
  assert.equal(thumbnail.height, 32)
  assert.throws(() => store.preview(nested.id, 'Original', NaN))
  assert.throws(() => store.preview(nested.id, 'Original', 4097))
  assert.throws(() => store.copy('../test.png', 'Pixel'))
  const { name: secondName } = store.known.get(copy.id)
  fs.copyFileSync(path.join(folder, secondName), first)
  assert.throws(() => store.copy(meta.id, 'Pixel'))
  assert.throws(() => store.preview(meta.id, 'Original', 256))
  fs.writeFileSync(path.join(folder, 'invalid.png'), Buffer.from('bad'))
  fs.writeFileSync(path.join(folder, '.partial.png'), Buffer.from('bad'))
  fs.writeFileSync(path.join(folder, 'other.txt'), 'untouched')
  const index = store.index()
  assert.equal(index.photos.length, 2)
  assert.equal(index.skipped, 2)
  assert.throws(() => store.read('../test.png'))
  assert.equal(fs.readFileSync(path.join(folder, 'other.txt'), 'utf8'), 'untouched')
})

test('linked, nested and replaced photo directories cannot redirect reads or writes', t => {
  const storage = fixture(t)
  const folder = storage.photoFolder()
  const store = new PhotoStore(folder)
  const item = store.capture(bytes, origin, version)
  const name = store.known.get(item.id).name
  fs.linkSync(path.join(folder, name), path.join(folder, 'duplicate.png'))
  assert.equal(store.index().skipped, 2)
  fs.mkdirSync(path.join(folder, '.git'))
  assert.throws(() => store.capture(bytes, origin, version))
  fs.rmdirSync(path.join(folder, '.git'))
  fs.renameSync(folder, folder + '-old')
  fs.symlinkSync(folder + '-old', folder, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => storage.photoFolder())
  assert.throws(() => store.capture(bytes, origin, version))
  fs.unlinkSync(folder)
  fs.mkdirSync(folder)
  assert.throws(() => storage.photoFolder())
  assert.throws(() => store.index())
  assert.deepEqual(fs.readdirSync(folder), [])
})

test('photo worker drains writes on close and indexes an earlier capture after restart', async t => {
  const storage = fixture(t)
  const photos = new Photos(storage)
  t.after(() => photos.close())
  const request = { bytes, origin, version, at: Date.now(), offset: 0 }
  const captured = photos.request('capture', request)
  await photos.close()
  const first = await captured
  await assert.rejects(photos.request('capture', request))
  const reopened = new Photos(storage)
  t.after(() => reopened.close())
  const index = await reopened.request('index')
  assert.deepEqual(index, { photos: [first], skipped: 0 })
  const view = await reopened.request('preview', { id: first.id, effect: 'Original', limit: 256 })
  assert.deepEqual(decode(inspect(view, false)), input)
  await assert.rejects(reopened.request('copy', { id: 'unknown', effect: 'Pixel' }))
  const writing = reopened.request('copy', { id: first.id, effect: 'Neon Glow' })
  await reopened.close()
  assert.equal((await writing).originalID, first.id)
  assert.equal(new PhotoStore(storage.photoFolder()).index().photos.length, 2)
})
