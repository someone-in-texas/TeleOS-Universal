'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { publicTree } = require('./public-source.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { until } = require('./renderer.cjs')

const source = 'https://github.com/example/windward'
const origin = { source, owner: '882', repository: '884', branch: 'main', commit: 'b'.repeat(40) }
const id = 'example.day-trip'
const pad = 'example.harbor-pad'

function service() {
  const xml = '<shop format="1"><id>example.windward</id><name>Windward</name><publisher>Example</publisher>' +
    '<version>1</version><description>Trips and controls</description><collection name="First">' +
    '<cartridge><folder>Day Trip</folder></cartridge><controller><folder>Input</folder></controller></collection></shop>'
  const game = '<cartridge schema="1" id="' + id + '"><title>Day Trip</title><version>1.1</version>' +
    '<runtime type="web"/><repository>https://github.com/example/standalone</repository></cartridge>'
  const profile = '<controller schema="1" id="' + pad + '" name="Harbor Pad" version="2" driver="gamecontroller" ' +
    'layout="standard"><match vendor="Harbor Device"/><axes leftY="-leftY"/></controller>'
  const files = new Map([['TeleOS-Shop.xml', Buffer.from(xml)], ['Day Trip/cartridge.xml', Buffer.from(game)],
    ['Day Trip/index.html', Buffer.from('<!doctype html><title>Day Trip</title><p>Traveling independently</p>')],
    ['Day Trip/NOTICE', Buffer.from('Game notice')], ['Input/Controller.xml', Buffer.from(profile)],
    ['Input/NOTICE', Buffer.from('No extra files')], ['Elsewhere/index.html', Buffer.from('Outside')]])
  const tree = publicTree(files)
  const downloads = [], reads = []
  const checked = {
    revision: origin, index: () => tree,
    file(name, limit) { reads.push(name); return tree.verify(name, files.get(name), limit) },
    recheck() { return origin }
  }
  return { downloads, reads, shop(spec) {
    assert.equal(spec.source, source)
    return { ...checked, discovered: { id: 'example.windward', policy: 'version' } }
  }, package(spec) {
    const { commit, ...expected } = origin
    assert.deepEqual(spec, { ...expected, kind: spec.kind, pin: commit })
    return { ...checked, gameFile(name) {
      assert.equal(spec.kind, 'game')
      downloads.push(name)
      return files.get(name)
    } }
  } }
}

async function verifyFolderShop(desktop, { paint, changed }) {
  const { menu, management, storage, library, contents } = desktop
  const { repositories, catalogChecks: checks, packages, shops } = menu
  const registry = management.library.public
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !registry.reader && !registry.size && !checks.reader)
  const api = service()
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const confirm = async () => {
    assert.equal(menu.layer.key, 'packageReview', menu.toast)
    await click(menu.layer.action)
    await packages.finished
  }
  const listing = async i => {
    await send('home')
    await send('shop')
    await click('store-' + shops.stores.findIndex(shop => shop.id === 'example.windward'))
    await click('item-' + i)
    assert.equal(menu.layer.key, 'listing')
    assert.equal(shops.selected.id, i ? pad : id)
    assert.equal(menu.items.some(row => ['pkgApprove', 'catalogPreview'].includes(row.key)), false)
  }
  registry.reader = api.shop
  checks.reader = api.package
  await send('shop')
  await click('shops')
  await click('githubShop')
  repositories.submit(menu.layer.editor, source)
  for (const label of ['Check Source', 'Add Shop']) {
    assert.equal(menu.layer.model?.button, label)
    await click(menu.layer.action)
    await repositories.finished
  }
  assert.equal(menu.shop.id, 'example.windward', menu.toast)
  assert.deepEqual(api.reads, ['TeleOS-Shop.xml', 'Day Trip/cartridge.xml', 'Input/Controller.xml'])
  await listing(0)
  await click('pkgInstall')
  assert.equal(menu.layer.model.fields[0].source, source)
  await confirm()
  assert.equal(menu.layer.checked, false)
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(api.downloads, [])
  await until(contents, function copyReview() {
    return document.querySelector('.updateSources')?.textContent.includes('Independent copy') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'folderPackage')
  await send('back')
  assert.ok(!menu.games.some(game => game.id === id))

  await send('home')
  await send('shop')
  await click('shops')
  await click('managePublic-0')
  await click('gameTrust')
  await click(menu.layer.action)
  assert.ok(shops.trust.trusted(menu.shop))
  await listing(1)
  await click('pkgInstall')
  await confirm()
  assert.equal(menu.layer.checked, false)
  assert.equal(menu.layer.model.button, 'Import Controller')
  await click(menu.layer.toggle)
  await confirm()
  assert.ok(menu.home.profiles.some(item => item.id === pad), menu.toast)
  assert.deepEqual(fs.readdirSync(path.join(storage.controllerFolder(), 'Harbor Pad')), ['Controller.xml'])
  assert.deepEqual(api.downloads, [])
  await listing(0)
  const virtual = desktop.controllers.mode === 'virtual'
  if (virtual) await require('./package-pad.cjs').trustedFolder(desktop, changed)
  else {
    await click('pkgInstall')
    await confirm()
    assert.equal(menu.layer.model?.check, undefined)
    assert.equal(menu.layer.focus, 'back')
    await confirm()
  }
  assert.equal(menu.layer.key, 'listing', menu.toast)
  assert.ok(menu.games.some(game => game.id === id), menu.toast)
  assert.deepEqual(api.downloads, ['Day Trip/NOTICE', 'Day Trip/index.html'])
  const folder = path.join(storage.cartridgeFolder(), id)
  assert.equal(fs.readFileSync(path.join(folder, 'NOTICE'), 'utf8'), 'Game notice')
  assert.equal(library.channels.read(folder), 'direct')
  assert.ok(!receipts(storage).has(id) && !receipts(storage).has(pad))
  assert.equal(library.copies.records().get(id).pin, undefined)
  registry.reader = checks.reader = null
  await send('home')
  await send('shop')
  await click('shops')
  await click('managePublic-0')
  management.confirm = async prompt => {
    assert.ok(prompt.detail.includes(source))
    return { response: 1 }
  }
  await click('removePublicShop')
  management.confirm = null
  assert.equal(registry.size, 0)
  await send('home')
  menu.shelf(id)
  await send('select')
  await until(desktop.live.game.contents, function away() {
    return TeleOS.id === 'example.day-trip' && document.body.textContent.includes('Traveling independently')
  })
  await desktop.stop()
  menu.shelf()
  return virtual
}

module.exports = { verifyFolderShop }
