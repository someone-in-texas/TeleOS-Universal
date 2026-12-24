'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chunk } = require('../src/photos/png.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { readShop } = require('../src/packages/shop.cjs')
const { presentShop } = require('../src/runtime/shops.cjs')

const root = path.resolve(__dirname, '../vendor/contract/fixtures')
const manifest = 'TeleOS-Shop.xml'
const xml = '<shop format="1"><id>example.studio</id><name>Arcade</name><version>1</version>' +
  '<publisher>Example</publisher><description>Browse</description>'
const doc = entries => Buffer.from(xml + '<collection name="Shelf">' + entries + '</collection></shop>')
const game = fields => '<cartridge><folder>Game</folder>' + fields + '</cartridge>'
const basic = '<cartridge schema="1" id="example.moon"><title>Moon</title><runtime type="web"/></cartridge>'
const bench = new Map([['Game/cartridge.xml', Buffer.from(basic)], ['Game/index.html', Buffer.from('Hello')]])
const icon = color => encode({ width: 1, height: 1, rgba: Buffer.from([color, 16, 40, 255]) })

test('SHOP-03 read just the declarations and local media, leaving unrelated scripts and repository paths alone', () => {
  const names = [manifest, 'Bench/cartridge.xml', 'Bench/site/index.html', 'Bench/site/log.html', 'Pad/Controller.xml']
  const files = new Map(names.map(name => [name, fs.readFileSync(path.join(root, name))]))
  const shop = readShop(files)
  assert.equal(shop.entries[0].title, 'Signal Bench')
  assert.equal(shop.entries[0].package.info.maxPlayers, 4)
  assert.equal(shop.entries[0].package.info.hasLog, true)
  assert.equal(shop.entries[1].title, 'Test Pad')
  assert.equal(shop.entries[1].package.driver, 'hid')
  assert.equal(shop.usage.manifests, files.get(names[1]).length + files.get(names[4]).length)
  for (const name of names) {
    const copy = new Map(files)
    copy.delete(name)
    assert.throws(() => readShop(copy))
  }
  const remote = '<cartridge id="sample.demo"><repository>https://github.com/Dev/Example</repository>' +
    '<identity owner="1" repository="42"/><commit>' + '9'.repeat(40) + '</commit>' +
    '<screenshots source="repository"><screenshot src="demo.png" caption="Sample"/></screenshots></cartridge>'
  const snapshot = readShop({ get(name) { assert.equal(name, manifest); return doc(remote) } })
  const [item] = snapshot.entries
  assert.equal(item.package, undefined)
  assert.equal(item.packageID, 'sample.demo')
  assert.deepEqual(item.pictures, [])
  assert.equal(snapshot.usage.media, 0)
})

test('SHOP-02 each shelf resolves equivalent sources and only the first exact path supplies the cover', () => {
  function shelf(label, spelling) {
    return '<collection name="' + label + '"><cartridge id="example.demo">' +
      '<repository>https://github.com/Example/Demo</repository><commit>' + 'a'.repeat(40) + '</commit>' +
      '<subdirectory>' + spelling + '</subdirectory><cover src="' + spelling + '.png"/></cartridge></collection>'
  }
  const first = 'Cafe\u0301', second = 'Café'
  const bytes = Buffer.from(xml + shelf('Play', first) + shelf('New', second) + '</shop>')
  const files = new Map([[manifest, bytes], [second + '.png', icon(0)]])
  assert.throws(() => readShop(files))
  const cover = icon(255)
  files.set(first + '.png', cover)
  const catalog = readShop(files)
  assert.equal(catalog.entries.length, 1)
  assert.equal(catalog.entries[0].artwork.bytes, cover)
  assert.equal(catalog.shelves[1].members[0].endsWith('/' + second), true)
  const shop = presentShop(files, new Map(), 'example')
  assert.deepEqual(shop.shelves.map(s => s.ids), [['example.demo'], ['example.demo']])
  assert.equal(shop.items['example.demo'].subdirectory, first)
})

test('SHOP-03 prefer developer art until a curator overrides it and count shared images once', () => {
  const files = new Map(bench)
  const blue = icon(0), red = icon(255)
  const listing = '<shopListing><icon src="art.png"/><minimumAge>0</minimumAge><requirement>Pad</requirement>' +
    '<screenshot src="art.png" caption="Play"/><detail name="Length">Short</detail></shopListing>'
  files.set('Game/cartridge.xml', Buffer.from(basic.replace('<runtime', '<icon src="art.png"/>' + listing + '<runtime')))
  files.set('Game/art.png', blue)
  files.set('featured.png', red)
  const cover = '<cover src="featured.png"/>'
  const description = '<description>Explore</description><genre>Puzzle</genre><label>Curator</label>'
  files.set(manifest, doc(game(cover + description)))
  const { entries: [original], usage } = readShop(files)
  assert.equal(original.artwork.bytes, blue)
  assert.equal(original.title, 'Moon')
  assert.equal(original.summary, 'Explore')
  assert.equal(original.genre, 'Puzzle')
  assert.equal(original.pictures[0].image, original.artwork)
  assert.equal(original.pictures[0].caption, 'Play')
  assert.equal(original.package.minimumAge, 0)
  assert.deepEqual(original.package.requirements, ['Pad'])
  assert.deepEqual(original.package.details, [{ name: 'Length', value: 'Short' }])
  assert.equal(usage.media, blue.length + red.length)
  assert.equal(usage.pixels, 2)
  files.set(manifest, doc(game(cover.replace('/>', ' mode="override"/>') +
    '<screenshots><screenshot src="featured.png" caption="Feature"/></screenshots>')))
  const [curated] = readShop(files).entries
  assert.equal(curated.artwork.bytes, red)
  assert.equal(curated.pictures[0].caption, 'Feature')
  files.delete('Game/art.png')
  assert.throws(() => readShop(files))
})

test('SHOP-02 reject a mismatch or an ID collision discovered after reading the package', () => {
  const files = new Map(bench)
  files.set(manifest, doc(game('').replace('<cartridge>', '<cartridge id="other.game">')))
  assert.throws(() => readShop(files), /differs/)
  files.set(manifest, doc(game('') + '<controller id="example.moon"><repository>https://github.com/X/Y</repository></controller>'))
  assert.throws(() => readShop(files), /Conflicting/)
})

test('SHOP-03 bound aggregate image and manifest costs across unrelated entries', () => {
  const head = Buffer.from('00000f00000008700806000000', 'hex')
  // Headers only, to exercise the pixel budget without decoding 83 megapixels.
  const png = Buffer.concat([icon(1).subarray(0, 8), chunk('IHDR', head), chunk('IDAT', Buffer.from([0])),
    chunk('IEND', Buffer.alloc(0))])
  const entries = Array.from({ length: 10 }, (_, i) => '<cartridge><repository>https://github.com/S/G' +
    i + '</repository><cover src="Image' + i + '.png"/></cartridge>')
  const shop = { get(name) { return name === manifest ? doc(entries.join('')) : png } }
  assert.throws(() => readShop(shop), /budget/)
  entries.pop()
  assert.equal(readShop(shop).usage.pixels, 9 * 3840 * 2160)
  const expanded = Buffer.concat([png.subarray(0, -12), chunk('tEXt', Buffer.alloc(3800000)), png.subarray(-12)])
  assert.throws(() => readShop({ get(name) { return name === manifest ? doc(entries.join('')) : expanded } }), /oversized/)
  const big = basic.padEnd(8 * 1024 ** 2)
  const repeated = Array.from({ length: 3 }, (_, i) => game('').replace('Game', 'Game' + i))
  const files = new Map([[manifest, doc(repeated.join(''))]])
  for (let i = 0; i < 3; i++) {
    files.set('Game' + i + '/cartridge.xml', Buffer.from(big.replace('moon', 'sun' + i)))
    files.set('Game' + i + '/index.html', Buffer.from('Hi'))
  }
  assert.throws(() => readShop(files), /oversized/)
})
