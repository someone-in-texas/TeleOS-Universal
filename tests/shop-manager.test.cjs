'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { localOffer, orbitID, orbitRoot } = require('../src/runtime/shops.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { ShopManager } = require('../src/console/shop-manager.cjs')
const { controlsAvailable } = require('../src/console/commands.cjs')
const { scratch } = require('../tools/scratch.cjs')
const orbit = require('../reference/mac/orbit.json')

const game = orbitID + '.relay'
const folder = 'packages/Orbit Relay'
const manifest = orbit.files[orbitRoot + folder + '/cartridge.xml']
const entry = { id: game, packageID: game, folder, label: 'Test', entryID: 'game/folder/' + folder,
  kind: 'game', details: { network: 'offline', manifest } }
const store = { id: orbitID, name: 'Example', publisher: 'Test', channel: 'example', items: { [game]: entry },
  shelves: [{ name: 'Examples', ids: [game] }], art: {} }

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'review-'))
  const storage = openStorage(base)
  t.after(() => { storage.close(); fs.rmSync(base, { recursive: true, force: true }) })
  const menu = new ConsoleMenu({ game: { id: 'example.first' }, media: new Map(), profiles: [], shops: [store] },
    storage, 'linux-arm64')
  const host = { root: path.join(base, 'app'), menu, storage, ready: true, active: true, gallery: {},
    capture: { pending: new Set() }, window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false } }
  host.profiles = new ProfileManager(host)
  const manager = new ShopManager(host)
  for (const key of ['shop', 'select', 'click-item-0']) menu.action(key)
  assert.equal(menu.layer.key, 'listing')
  return { host, menu, manager, root: storage.cartridgeFolder() }
}

test('SHOP-15 only the two pinned, local, offline examples can be reviewed', () => {
  assert.equal(localOffer(store, entry), true)
  const pad = orbitID + '.pad'
  const controller = { ...entry, id: pad, packageID: pad, kind: 'controller', folder: 'packages/Orbit Pad',
    details: { network: 'offline', manifest: orbit.files[orbitRoot + 'packages/Orbit Pad/Controller.xml'] } }
  assert.equal(localOffer(store, controller), true)
  for (const change of [{ id: pad }, { packageID: pad }, { folder: '../item' }, { kind: 'controller' },
    { access: 'external' }, { repository: 'example/repo' }, { details: { network: 'offline' } },
    { details: { ...entry.details, minimum: '99.0' } }, { details: { manifest, network: 'https' } }]) {
    assert.equal(localOffer(store, { ...entry, ...change }), false)
  }
  assert.equal(localOffer({ ...store, channel: 'included' }, entry), false)
  assert.equal(localOffer({ ...store, id: 'another.shop' }, entry), false)
})

test('SHOP-15 a missing local source is never authorized by the listing or a wishlist bookmark', t => {
  const { menu, manager, root } = setup(t)
  menu.action('click-wish')
  manager.action(menu.action('click-reviewShop'))
  assert.equal(menu.layer.key, 'problem')
  assert.ok(!menu.layer.text.includes(root))
  menu.back()
  assert.equal(menu.layer.key, 'listing')
  manager.action('installShop')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('SHOP-15 only an active desktop at rest can review the listing', t => {
  for (const change of [
    h => { h.menu.pad = true }, h => { h.menu.full = true }, h => { h.menu.suspended = true },
    h => { h.live = {} }, h => { h.active = false }, h => { h.menu.phase = 'loading' },
    h => { h.profiles.busy = true }, h => { h.log = {} }, h => { h.ending = true },
    h => { h.transitioning = true }, h => { h.window.isMinimized = () => true },
    h => { h.capture.pending.add({}) }, h => { h.gallery.saving = true }
  ]) {
    const { menu, host, manager, root } = setup(t)
    change(host)
    assert.equal(manager.available(menu.layer), false)
    manager.action('reviewShop')
    assert.equal(menu.layer.key, 'listing')
    assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
})

test('SHOP-15 even a matching UI action cannot install without a live review', t => {
  const { host, menu, manager, root } = setup(t)
  const review = { label: 'Review', version: '1.0', key: 'installShop-2' }
  menu.show('shopReview', { review })
  assert.equal(menu.layer.focus, 'back')
  assert.equal(controlsAvailable(host), false)
  assert.equal(menu.action('click-installShop-1'), undefined)
  assert.equal(menu.layer.focus, 'back')
  manager.action(menu.action('click-installShop-2'))
  assert.equal(menu.layer.key, 'listing')
  menu.show('shopReview', { review })
  menu.action('select', true)
  assert.equal(menu.layer.key, 'listing')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})
