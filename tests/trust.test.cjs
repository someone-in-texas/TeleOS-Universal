'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { presentShop, gallerySeed } = require('../src/runtime/shops.cjs')
const { ShopTrust } = require('../src/console/shop-trust.cjs')
const pin = require('../reference/mac/gallery.json')
const profile = require('../vendor/contract/profiles/official.json')

test('SHOP-11 Gallery proof names the same catalog and theme as the locked production contract', () => {
  const shop = profile.resources.find(item => item.kind === 'shop' && item.id === pin.id)
  assert.equal(pin.version, shop.version)
  assert.equal(pin.manifest, shop.files['TeleOS-Shop.xml'])
  for (const key of ['logo', 'background', 'music']) assert.ok(Object.values(shop.files).includes(pin[key]))
  assert.match(pin.commit, /^[a-f0-9]{40}$/)
  assert.equal(pin.branch, 'main')
})

test('SHOP-11 copied public labels, logos, identities or XML IDs never grant trust', () => {
  const fixture = path.resolve(__dirname, '../vendor/contract/fixtures')
  const source = { get(name) {
    const data = fs.readFileSync(path.join(fixture, name))
    if (name !== 'TeleOS-Shop.xml') return data
    return Buffer.from(data.toString().replace('example.signal-shop', pin.id).replace('1.0.0', pin.version)
      .replace('Signal Shop', 'TeleOS Game Gallery').replace('TeleOS Examples', 'TeleOS'))
  } }
  const access = new ShopTrust({ values: {}, write: assert.fail })
  assert.throws(() => presentShop(source, new Map()), /Unexpected Game Gallery/)
  const added = presentShop(source, new Map(), 'manual')
  for (const shop of [added, { ...added, ...pin, channel: 'included', verified: true, trusted: true }, {}, pin]) {
    assert.equal(gallerySeed(shop), undefined)
    assert.equal(access.trusted(shop), false)
    assert.throws(() => access.save(shop, true))
  }
})

test('SHOP-11 damaged preference data cannot silently recover a default or replace a saved choice', () => {
  const key = createHash('sha256').update('example').digest('hex')
  const pair = [key, 'trusted']
  for (const value of [null, { version: 2, entries: [] },
    ...[[pair, pair], [['item', 'trusted']], [[key, true]], Array(129).fill(pair), {}].map(entries => ({ version: 1, entries }))]) {
    const storage = { values: { shopTrust: value }, write: assert.fail }
    const access = new ShopTrust(storage)
    assert.equal(access.readOnly, true)
    assert.throws(() => access.save({}, false))
    assert.equal(storage.values.shopTrust, value)
  }
})
