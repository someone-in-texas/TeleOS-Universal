'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { exported } = require('./activate.cjs')
const { folders, upstream } = require('./folder-source.cjs')
const { inspectFolder, receiveFolder } = require('../src/updates/public-package.cjs')
const { activateFolder } = require('../src/runtime/public-install.cjs')
const { inventory } = require('../src/updates/inventory.cjs')
const { receipts } = require('../src/updates/receipts.cjs')

async function prepare(t, profile, config) {
  const h = await exported(t)
  const api = await folders({ profile, ...config })
  const { shop, item, spec } = api
  const plan = await inspectFolder(spec, api)
  const fetch = () => receiveFolder(spec, plan, api)
  const download = await fetch()
  const target = path.join(profile ? h.storage.controllerFolder() : h.storage.cartridgeFolder(),
    profile ? plan.release.title : item.id)
  const file = path.join(target, profile ? 'Controller.xml' : 'cartridge.xml')
  const install = (options = {}, data = download) => activateFolder(data, shop, item, {
    library: h.library, catalog: h.profiles, signal: api.signal, active: api.active,
    verify: async () => true, confirm: selected => selected === plan, ...options
  })
  return { h, api, file, install, fetch, target, download }
}

for (const profile of [true, false]) {
  const title = profile ? 'controller' : 'game'
  test('SHOP-15 public folder ' + title + ' reopens offline as an independent copy', async t => {
    const { h, api, file, install, fetch, target, download } = await prepare(t, profile)
    const { shop, item } = api
    h.library.channels = undefined
    await assert.rejects(activateFolder(download, { ...shop }, item, {}))
    await assert.rejects(activateFolder(download, shop, { ...item }, {}))
    await assert.rejects(h.install({}, download))
    const copy = await install({ verify: async () => {
      assert.equal(fs.existsSync(file), false)
      return true
    } })
    assert.equal(copy.id, item.id)
    assert.equal(copy.xmlOnly, profile)
    assert.equal(receipts(h.storage).size, 0)
    assert.equal(h.channels.read(target), 'direct')
    assert.deepEqual(fs.readFileSync(file), api.files.get(item.folder + '/' + path.basename(file)))
    await assert.rejects(install())
    await assert.rejects(install({}, await fetch()))
    api.files.clear()
    h.reopen()
    assert.equal(receipts(h.storage).size, 0)
    if (profile) {
      assert.deepEqual(fs.readdirSync(target), ['Controller.xml'])
      assert.equal(h.home.profiles[0].id, item.id)
      assert.equal(h.library.copies.records().size, 0)
    } else {
      assert.equal(fs.readFileSync(path.join(target, 'NOTICE'), 'utf8'), 'Notice')
      assert.equal(h.library.open(item.id).metadata.id, item.id)
      const record = h.library.copies.records().get(item.id)
      assert.equal(record.shop, shop.key)
      assert.equal(record.pin, undefined)
      assert.equal(record.direct, undefined)
      const update = inventory(h.library).items[0]
      assert.equal(update.source, upstream)
      assert.equal(update.pin, undefined)
    }
  })

  test('SHOP-15 late changes to the ' + title + ' or subscription cannot publish it', async t => {
    for (const reason of ['tamper', 'revoke', 'cancel', 'duplicate', 'channel', 'registration']) {
      if (profile && reason === 'registration') continue
      const { h, api, file, install, target, download } = await prepare(t, profile)
      if (reason === 'tamper') download.files.get(path.basename(file))[0] ^= 1
      if (reason === 'channel') h.library.channels.read = () => 'pinned'
      if (reason === 'registration') {
        h.library.copies.storage = { ...h.storage, write() { throw new Error('Full volume') } }
      }
      await assert.rejects(install({
        verify: async () => {
          if (reason === 'duplicate') h.home.profiles.push({ id: api.item.id })
          return reason !== 'revoke'
        },
        confirm: () => reason !== 'cancel'
      }))
      assert.equal(fs.existsSync(target), false)
      assert.equal(receipts(h.storage).size, 0)
      assert.equal(h.library.copies.records().size, 0)
    }
  })
}

test('SHOP-15 finish an interrupted folder export offline without a channel helper or new pin', async t => {
  const { reviewPublication, finishPublication } = require('../src/runtime/resume-install.cjs')
  for (const profile of [true, false]) {
    const { h, api, file, install } = await prepare(t, profile)
    const { id } = api.item
    h.library.channels = undefined
    const { linkSync } = fs
    try {
      fs.linkSync = (from, to) => {
        linkSync(from, to)
        if (to === file) throw new Error('Stopped')
      }
      await assert.rejects(install(), /Stopped/)
    } finally { fs.linkSync = linkSync }
    h.reopen()
    h.library.channels = undefined
    const view = reviewPublication(h.library, h.profiles)
    assert.equal(view.source, undefined)
    assert.equal(view.id, id)
    assert.ok(finishPublication(view, h.library, h.profiles, () => true))
    h.reopen()
    assert.equal(receipts(h.storage).size, 0)
    if (profile) assert.ok(h.home.profiles.some(item => item.id === id))
    else assert.equal(h.library.open(id).metadata.id, id)
  }
})
