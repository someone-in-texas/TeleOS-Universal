'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { tree, recheck } = require('../src/packages/tree.cjs')
const { scratch } = require('../tools/scratch.cjs')
const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')

function folder(t) {
  const value = fs.mkdtempSync(path.join(scratch().temp, 'package-'))
  t.after(() => fs.rmSync(value, { recursive: true, force: true }))
  return value
}

test('SHOP-15 unchanged fixture trees match the pinned Swift LocalShopInstall on Apple Silicon', () => {
  // Vendor fixtures are byte-preserving on every checkout.
  for (const [name, digest] of [
    ['Bench', 'afa4fbadc82318d6b92025b34676c9b80d4be442f05fa696f26363980c102594'],
    ['Pad', '7a820bfd1ead7bc6eb3f58209dc7d9fdc899c249a8db282e26b3c02b2c71e895']
  ]) assert.equal(tree(path.join(fixtures, name)).digest, digest)
})

test('SHOP-15 hash canonical names, complete file contents, empty entries and boundaries while copying', t => {
  const dir = folder(t)
  fs.mkdirSync(path.join(dir, 'Empty'))
  fs.mkdirSync(path.join(dir, 'Shelf'))
  fs.writeFileSync(path.join(dir, 'Shelf/cafe\u0301'), Buffer.alloc(0))
  fs.writeFileSync(path.join(dir, '.invisible'), 'ignored')
  const blocks = Buffer.concat([Buffer.alloc(2 * 1024 ** 2, 10), Buffer.from('end')])
  fs.writeFileSync(path.join(dir, 'z'), blocks)
  const digest = createHash('sha256').update('D\0Empty\0D\0Shelf\0F0\0Shelf/café\0F' +
    blocks.length + '\0z\0').update(blocks).digest('hex')
  const visited = [], writes = []
  const value = tree(dir, { copy: {
    mkdir: name => visited.push(name + '/'),
    open: name => {
      visited.push(name)
      return { write: bytes => writes.push(Buffer.from(bytes)), close() {} }
    }
  } })
  assert.deepEqual(visited, ['Empty/', 'Shelf/', 'Shelf/café', 'z'])
  assert.ok(writes.length >= 3)
  assert.deepEqual(Buffer.concat(writes), blocks)
  assert.equal(value.digest, digest)
  assert.equal(value.count, 2)
  assert.equal(value.size, blocks.length)
  assert.throws(() => tree(dir, { strict: true }))
  const old = tree(dir)
  fs.rmdirSync(path.join(dir, 'Empty'))
  assert.throws(() => recheck(old.records))
  assert.notEqual(tree(dir).digest, digest)
})

test('SHOP-15 reject copied links, devices, aliases, conflicting names, oversize files and cancellation', t => {
  const dir = folder(t), other = folder(t)
  const file = path.join(dir, 'example')
  fs.writeFileSync(file, 'data')
  assert.throws(() => tree(dir, { canceled: () => true }), /canceled/)
  const matched = tree(dir)
  fs.renameSync(file, path.join(other, 'moved'))
  fs.writeFileSync(file, 'data')
  assert.throws(() => recheck(matched.records))
  fs.linkSync(file, path.join(other, 'alias'))
  assert.throws(() => tree(dir))
  fs.unlinkSync(path.join(other, 'alias'))
  fs.symlinkSync(other, path.join(dir, 'linked'), 'junction')
  assert.throws(() => tree(dir))
  fs.unlinkSync(path.join(dir, 'linked'))
  if (process.platform !== 'win32') {
    fs.writeFileSync(path.join(dir, 'COM1.txt'), '')
    assert.throws(() => tree(dir))
    fs.unlinkSync(path.join(dir, 'COM1.txt'))
  }
  const upper = path.join(dir, 'EXAMPLE')
  if (!fs.existsSync(upper)) {
    fs.writeFileSync(upper, '')
    assert.throws(() => tree(dir))
    fs.unlinkSync(upper)
  }
  fs.truncateSync(file, 512 * 1024 ** 2 + 1)
  assert.throws(() => tree(dir), /512 MiB/)
})

test('SHOP-15 detect file or membership changes during a read and reject a second activation manifest', t => {
  const dir = folder(t), temp = folder(t)
  const file = path.join(dir, 'Entry')
  fs.writeFileSync(file, 'game')
  fs.writeFileSync(path.join(temp, 'manifest'), 'manifest')
  function change(operation) {
    return { open() { return { write: operation, close() {} } } }
  }
  assert.throws(() => tree(dir, { copy: change(() => fs.appendFileSync(file, 'edit')) }))
  const extra = path.join(dir, 'new')
  assert.throws(() => tree(dir, { copy: change(() => fs.writeFileSync(extra, 'extra')) }))
  const manifest = path.join(temp, 'manifest')
  const expected = tree(dir, { strict: true, manifest })
  fs.copyFileSync(manifest, path.join(dir, 'cartridge.xml'))
  assert.equal(tree(dir).digest, expected.digest)
  assert.throws(() => tree(dir, { strict: true, manifest }))
})
