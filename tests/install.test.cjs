'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { installGame } = require('../src/packages/install.cjs')
const { readLocked } = require('../src/packages/files.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { scratch } = require('../tools/scratch.cjs')

const yes = () => true
const hash = data => createHash('sha256').update(data).digest('hex')
function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'checked-install-'))
  const storage = openStorage(base)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const root = storage.cartridgeFolder()
  const name = 'example.bench'
  const target = path.join(root, name)
  const manifest = path.join(target, 'cartridge.xml')
  const asset = path.join(target, 'site/index.html')
  const files = new Map()
  for (const file of ['cartridge.xml', 'site/index.html', 'site/log.html']) {
    files.set(file, fs.readFileSync(path.resolve(__dirname, '../vendor/contract/fixtures/Bench', file)))
  }
  files.set('NOTICE', Buffer.from('Fixture'))
  const expected = Object.fromEntries([...files].map(([key, bytes]) => [key, hash(bytes)]))
  const install = check => installGame(root, name, files, expected, check)
  return { root, target, files, expected, install, manifest, asset, base, storage }
}

test('SHOP-15 install an independent copy, publish the manifest last, preserve every original and refuse a repeat', t => {
  const { root, target, files, expected, install, manifest, asset } = setup(t)
  let calls = 0
  const location = install(() => {
    assert.equal(fs.existsSync(manifest), false)
    assert.equal(fs.existsSync(asset), !!calls++)
    return true
  })
  assert.equal(calls, 2)
  assert.equal(location, target)
  assert.deepEqual(readLocked(location, expected), files)
  files.get('site/index.html').fill(0)
  assert.equal(hash(fs.readFileSync(asset)), expected['site/index.html'])
  assert.deepEqual(fs.readdirSync(root).sort(), ['example.bench', 'owner'])
  files.set('site/index.html', fs.readFileSync(asset))
  assert.throws(() => install(yes), /exists/)
  assert.deepEqual(readLocked(location, expected), files)
})

test('SHOP-15 block stale permission and remove only unchanged files written by this attempt', t => {
  const { root, target, install, manifest } = setup(t)
  for (const denied of [() => false, () => undefined, () => Promise.resolve(true)]) {
    assert.throws(() => install(denied), /canceled/)
  }
  let attempts = 0
  assert.throws(() => install(() => !attempts++), /canceled/)
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      fs.writeFileSync(path.join(target, 'other'), 'Preserve')
      throw new Error('Lost focus')
    }
    return true
  }), /Lost focus/)
  assert.equal(fs.existsSync(manifest), false)
  assert.deepEqual(fs.readdirSync(target), ['other'])
  assert.equal(fs.readFileSync(path.join(target, 'other'), 'utf8'), 'Preserve')
})

test('SHOP-15 reject a changed inactive tree and retain edits without exposing a game', t => {
  const { install, manifest, asset, target } = setup(t)
  assert.throws(() => install(() => {
    if (fs.existsSync(asset)) fs.writeFileSync(asset, 'External edit')
    return true
  }))
  assert.equal(fs.readFileSync(asset, 'utf8'), 'External edit')
  assert.equal(fs.existsSync(manifest), false)
  assert.deepEqual(fs.readdirSync(target), ['site'])
})

test('SHOP-15 preserve a changed staging file and reject a new manifest at the final path', t => {
  const { root, install, manifest, target } = setup(t)
  let file
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      file = path.join(root, fs.readdirSync(root).find(n => n.startsWith('.manifest-')))
      fs.writeFileSync(file, 'New file')
    }
    return true
  }))
  assert.equal(fs.readFileSync(file, 'utf8'), 'New file')
  assert.equal(fs.existsSync(target), false)
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) fs.writeFileSync(manifest, 'Owner')
    return true
  }))
  assert.equal(fs.readFileSync(manifest, 'utf8'), 'Owner')
  assert.deepEqual(fs.readdirSync(target), ['cartridge.xml'])
})

test('SHOP-15 keep a swapped folder untouched and never traverse a replacement link', t => {
  const { base, install, target, manifest } = setup(t)
  const elsewhere = path.join(base, 'Elsewhere')
  fs.mkdirSync(elsewhere)
  fs.writeFileSync(path.join(elsewhere, 'keep'), 'intact')
  const previous = path.join(base, 'Previous')
  assert.throws(() => install(() => {
    if (fs.existsSync(target)) {
      fs.renameSync(target, previous)
      fs.symlinkSync(elsewhere, target, 'junction')
    }
    return true
  }))
  assert.deepEqual(fs.readdirSync(elsewhere), ['keep'])
  assert.equal(fs.existsSync(manifest), false)
  assert.equal(fs.existsSync(path.join(previous, 'cartridge.xml')), false)
})

test('SHOP-15 reject traversal and incomplete or modified byte selections before creating any file', t => {
  const { root, files, expected, install } = setup(t)
  for (const name of ['../outside', '.private', 'drive:ads', 'site/CON', 'sub//page.html']) {
    files.set(name, Buffer.from('reject'))
    assert.throws(() => installGame(root, 'game', files, { ...expected, [name]: hash('reject') }, yes))
    files.delete(name)
  }
  assert.throws(() => installGame(root, '../item', files, expected, yes))
  files.set('cartridge.xml', Buffer.from('changed'))
  assert.throws(() => install(yes))
  files.delete('cartridge.xml')
  assert.throws(() => install(yes))
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('SHOP-15 clean up our short writes and fail closed on a volume without hard links', t => {
  const { root, install } = setup(t)
  const write = fs.writeFileSync
  for (const length of [0, 4]) {
    const mock = t.mock.method(fs, 'writeFileSync', (fd, bytes) => {
      if (bytes.toString().includes('<cartridge')) return write(fd, bytes)
      write(fd, bytes.subarray(0, length))
      throw new Error('No space')
    })
    assert.throws(() => install(yes), /No space/)
    mock.mock.restore()
    assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
  const link = t.mock.method(fs, 'linkSync', () => { throw new Error('Unsupported volume') })
  assert.throws(() => install(yes), /Unsupported volume/)
  link.mock.restore()
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})
