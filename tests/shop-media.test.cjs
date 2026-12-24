'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { publicTree } = require('../src/checks/public-source.cjs')
const { fetchMedia, readMedia, manifest } = require('../src/updates/shop-media.cjs')
const { readShop } = require('../src/packages/shop.cjs')
const { game, image, xml } = require('./public-gallery.cjs')

const pad = readFileSync(join(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml'))
const files = () => new Map([
  [manifest, Buffer.from(xml().toString().replace('</collection>', '<cartridge><folder>Game</folder></cartridge>' +
    '<controller><folder>Input</folder></controller></collection>'))],
  ['Game/cartridge.xml', game('1', 'example.trip', '<developerLog src="log.html"/><icon src="cover.png"/>' +
    '<shopListing><screenshot src="play.png" caption="Drive"/></shopListing>')],
  ['Game/index.html', Buffer.from('entry')], ['Game/log.html', Buffer.from('log')],
  ['Game/script.js', Buffer.from('script')], ['Input/Controller.xml', pad],
  ['art.png', image(10)], ['shot.png', image(20)], ['Game/cover.png', image(30)], ['Game/play.png', image(40)]
])

function load(input, seen = [], signal) {
  const tree = publicTree(input)
  return fetchMedia({ index: async () => tree, file: async (name, limit) => {
    seen.push(name)
    return tree.verify(name, input.get(name), limit)
  } }, input.get(manifest), signal)
}

test('SHOP-03 check folder declarations and page presence without fetching game code or other repositories', async () => {
  const seen = [], input = files()
  const { shop, cache } = await load(input, seen)
  assert.deepEqual(seen, ['Game/cartridge.xml', 'Input/Controller.xml', 'art.png', 'shot.png',
    'Game/cover.png', 'Game/play.png'])
  const local = readShop(input)
  assert.ok(local.entries[1].package.info.entryHash)
  const { entryHash, ...details } = local.entries[1].package.info
  local.entries[1].package.info = details
  assert.deepEqual(shop, local)
  const rebuilt = readMedia(cache.bytes, cache.digest)
  assert.deepEqual(rebuilt.shop, shop)
  assert.deepEqual(rebuilt.xml, input.get(manifest))
  assert.deepEqual(JSON.parse(cache.bytes).pages, ['Game/index.html', 'Game/log.html'])
  const changed = files()
  changed.set('Game/index.html', Buffer.from('new entry'))
  assert.equal((await load(changed)).cache.digest, cache.digest)
  changed.set('Game/play.png', image(50))
  assert.notEqual((await load(changed)).cache.digest, cache.digest)
})

test('SHOP-03 refuse missing pages, files and altered cache contents', async () => {
  for (const name of ['Game/cartridge.xml', 'Game/index.html', 'Game/log.html', 'Input/Controller.xml',
    'Game/cover.png', 'Game/play.png', 'art.png', 'shot.png']) {
    const input = files()
    input.delete(name)
    await assert.rejects(load(input))
  }
  const { cache } = await load(files())
  assert.throws(() => readMedia(cache.bytes, 'f'.repeat(64)))
  for (const edit of [v => v.pages.pop(), v => v.pages.push('Game/script.js'), v => v.pages.push(v.pages[0]),
    v => v.entries.push(v.entries[0]), v => v.entries.push(['Extra', 'YQ==']), v => v.entries.pop(),
    v => { v.entries[1][1] += ' ' }, v => { v.extra = true }]) {
    const value = JSON.parse(cache.bytes)
    edit(value)
    const bytes = Buffer.from(JSON.stringify(value))
    assert.throws(() => readMedia(bytes, createHash('sha256').update(bytes).digest('hex')))
  }
  const seen = []
  await assert.rejects(load(files(), seen, AbortSignal.abort()))
  assert.deepEqual(seen, [])
})
