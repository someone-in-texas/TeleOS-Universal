'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { local, readLocked } = require('../src/packages/files.cjs')
const { presentShop, orbitShop } = require('../src/runtime/shops.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { scratch } = require('../tools/scratch.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'checked-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'Archive')
  const web = path.join(root, 'Test Game')
  const file = path.join(web, 'main.html')
  fs.mkdirSync(web, { recursive: true })
  fs.writeFileSync(path.join(root, 'NOTICE'), 'Read')
  fs.writeFileSync(file, 'Game')
  return { root, base, web, file, expected: { 'Test Game/main.html': hash('Game'), NOTICE: hash('Read') } }
}

test('SHOP-15 read every original file and reject changes to the lock, file set, case or notices', t => {
  const { root, web, file, expected } = setup(t)
  const captured = readLocked(root, expected, 8)
  assert.equal(captured.size, 2)
  assert.throws(() => readLocked(root, expected, 7))
  assert.throws(() => readLocked(root, { ...expected, missing: hash('x') }))
  assert.throws(() => readLocked(root, { ...expected, 'Test Game': hash('x') }))
  assert.throws(() => readLocked(root, { ...expected, '../outside': hash('x') }))
  assert.throws(() => readLocked(root, { ...expected, NOTICE: hash('read') }))
  assert.throws(() => readLocked(root, { ...expected, notice: hash('Read') }))
  assert.throws(() => readLocked(root, {}))
  fs.writeFileSync(file, 'Edit')
  assert.throws(() => readLocked(root, expected))
  assert.equal(captured.get('Test Game/main.html').toString(), 'Game')
  fs.writeFileSync(file, 'Game')
  fs.writeFileSync(path.join(web, '.hidden'), 'Extra')
  assert.throws(() => readLocked(root, expected))
  fs.unlinkSync(path.join(web, '.hidden'))
  fs.mkdirSync(path.join(web, 'extra'))
  assert.throws(() => readLocked(root, expected))
})

test('SHOP-15 recheck all path components before resolving a selected file', t => {
  const { base, root, web, file } = setup(t)
  const stat = fs.lstatSync
  const seen = []
  let link
  t.mock.method(fs, 'lstatSync', (name, options) => {
    seen.push(name)
    return name === link ? { isSymbolicLink: () => true } : stat(name, options)
  })
  const expected = stat(file, { bigint: true })
  const original = local(file)
  assert.equal(original.ino, expected.ino)
  assert.equal(original.dev, expected.dev)
  assert.equal(original.mtimeNs, expected.mtimeNs)
  for (link of [base, root, web, file]) {
    seen.length = 0
    assert.throws(() => local(file), /without links/)
    assert.equal(seen.at(-1), link)
  }
  link = undefined
  assert.equal(local(file).ino, original.ino)
  assert.throws(() => local(web + path.sep + '.' + path.sep + 'main.html'))
})

test('SHOP-15 reject hard links, linked roots and indirect folders even with identical bytes', t => {
  const { base, root, web, file, expected } = setup(t)
  const alias = path.join(base, 'Alias')
  fs.symlinkSync(root, alias, 'junction')
  assert.throws(() => readLocked(alias, expected))
  const copy = path.join(base, 'copy')
  fs.linkSync(file, copy)
  assert.throws(() => readLocked(root, expected))
  fs.unlinkSync(copy)
  fs.renameSync(web, copy)
  fs.symlinkSync(copy, web, 'junction')
  assert.throws(() => readLocked(root, expected))
})

test('SHOP-03 expose content-addressed preview assets only and separate optional package selection', () => {
  const png = encode({ width: 2, height: 2, rgba: Buffer.alloc(16) })
  const media = new Map()
  const fixture = path.resolve(__dirname, '../vendor/contract/fixtures')
  const source = {
    get(name) {
      if (name === 'TeleOS-Shop.xml') {
        const text = fs.readFileSync(path.join(fixture, name), 'utf8')
        return Buffer.from(text.replace('<collection', '<theme><logo>Art Work/Logo.png</logo></theme><collection')
          .replace('<folder>Bench', '<cover src="Art Work/Logo.png"/><folder>Bench'))
      }
      if (name === 'Art Work/Logo.png') return png
      return fs.readFileSync(path.join(fixture, name))
    }
  }
  const shop = presentShop(source, media)
  const item = shop.items['example.bench']
  assert.equal(item.details.maxPlayers, 4)
  assert.equal(item.cover, shop.art.logo)
  assert.deepEqual([...media.keys()], ['shop/' + hash(png) + '.png'])
  assert.ok(!JSON.stringify(shop).includes('Art Work'))
  assert.ok(!JSON.stringify(shop).includes('Buffer'))
  assert.notEqual(presentShop(source, media, 'example').key, shop.key)
  assert.equal(orbitShop('', { files: {} }, media), undefined)
  assert.throws(() => orbitShop('', { files: { 'orbit/NOTICE': hash('Read') } }, media), /Unexpected shop/)
})
