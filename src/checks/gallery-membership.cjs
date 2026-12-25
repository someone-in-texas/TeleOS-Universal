'use strict'
const assert = require('node:assert/strict')
const { seed } = require('../packages/gallery.cjs')
const { openHome, bundledShop } = require('../runtime/cartridge.cjs')
const { LocalShops } = require('../runtime/local-shops.cjs')
const { gallerySeed, galleryStore } = require('../runtime/shops.cjs')
const { games } = require('./listing.cjs')
const { until } = require('./renderer.cjs')

// Replay the verified shipped files as an inert public response. The
// sample build contains no Gallery and uses a synthetic later edition.
async function verifyMembership(desktop, { paint, changed, keys }) {
  const { storage, catalog, menu, management, contents } = desktop
  const { shops, catalogChecks: checks, repositories } = menu
  const library = management.library.public
  assert.ok(desktop.smoke && !desktop.live && !library.reader && !checks.reader)
  const sent = key => desktop.dispatch(key)
  const click = key => sent('click-' + key)
  const files = bundledShop(desktop.root, menu.target, seed.id)
  const revision = { ...seed, commit: files ? seed.commit : 'a'.repeat(40) }
  const count = menu.home.localShops.count - Number(!!files)
  const xml = Buffer.from('<shop format="1"><id>' + seed.id + '</id><name>Test Shelf</name>' +
    '<publisher>TeleOS</publisher><version>1.4.0</version><description>Sample shop.</description>' +
    '<collection name="Today">' + games[0].xml + '</collection></shop>')
  const reopen = async () => {
    const home = openHome(desktop.root, menu.target)
    const local = new LocalShops(home, storage)
    await local.open()
    try {
      const fresh = galleryStore(local, storage)
      assert.ok(!fresh.blocked)
      assert.equal(fresh.instance, catalog.instance)
      assert.deepEqual(fresh.shop, catalog.shop)
      assert.equal(home.localShops.count, menu.home.localShops.count)
      assert.equal(shops.trust.trusted(fresh.shop), false)
    } finally { local.close() }
  }
  const remove = async () => {
    assert.equal(menu.layer.key, 'shops')
    assert.equal(shops.gallery, catalog.shop)
    assert.ok(catalog.registered && !management.confirm)
    const selected = shops.gallery
    let choice = 0
    management.confirm = async prompt => {
      assert.ok(prompt.detail.includes(seed.source) && prompt.defaultId === 0)
      return { response: choice++ }
    }
    await click('removeGallery')
    assert.equal(shops.gallery, selected)
    await click('removeGallery')
    management.confirm = null
    assert.equal(choice, 2)
    assert.equal(menu.layer.key, 'shop')
    assert.ok(!catalog.registered && !shops.gallery && !checks.included)
    assert.equal(shops.trust.trusted(selected), false)
    assert.equal(storage.values.galleryPermissions, undefined)
    assert.equal(storage.values.galleryChecks, undefined)
    assert.equal(menu.home.localShops.count, count)
    await reopen()
  }
  menu.shelf()
  await sent('shop')
  await click('shops')
  if (files) {
    assert.ok(shops.gallery && gallerySeed(shops.gallery))
    const home = openHome(desktop.root, menu.target)
    const occupied = Array.from({ length: 24 }, (_, i) => ({ id: 'example.full' + i, channel: 'included' }))
    home.shops.push(...occupied)
    const full = new LocalShops(home, storage)
    await full.open()
    try {
      assert.equal(galleryStore(full, storage).registered, false)
      assert.equal(home.localShops.count, 24)
      assert.equal(home.localShops.canAdd, false)
      assert.ok(occupied.every(shop => home.shops.includes(shop)))
    } finally { full.close() }
    await remove()
    await click('shops')
  }
  assert.equal(catalog.registered, false)
  let calls = 0
  library.reader = assert.fail
  checks.reader = async (source, signal) => {
    calls++
    assert.deepEqual(source, { source: seed.source, owner: seed.owner, repository: seed.repository,
      previous: seed.commit, kind: 'shop', branch: seed.branch })
    return { revision, file(name, limit) {
      if (files) return files.get(name, limit)
      assert.equal(name, 'TeleOS-Shop.xml')
      return xml
    }, recheck() { signal.throwIfAborted(); return revision } }
  }
  await click('githubShop')
  await until(contents, function addressEditor() { return document.activeElement?.id === 'repositoryURL' })
  await contents.insertText(seed.source)
  keys(contents, 'Enter')
  await changed(function checkAddress() { return menu.layer?.key === 'repositoryReview' })
  assert.equal(calls, 0)
  for (const label of ['Check Source', 'Add Shop']) {
    assert.equal(menu.layer.model?.button, label)
    assert.equal(menu.layer.focus, 'back')
    await click(menu.layer.action)
    await repositories.finished
  }
  assert.equal(calls, 2)
  library.reader = checks.reader = null
  assert.equal(shops.gallery, menu.shop)
  assert.equal(gallerySeed(menu.shop).commit, revision.commit)
  assert.equal(shops.trust.trusted(menu.shop), false)
  assert.equal(checks.status, 'Off')
  assert.equal(menu.home.localShops.count, count + 1)
  assert.equal(storage.values.galleryPermissions, undefined)
  await reopen()
  await until(contents, function verified() {
    const verified = document.querySelectorAll('.storeCard .verified')
    return verified.length === 1 && verified[0].textContent === 'Official' &&
      verified[0].querySelector('use')?.getAttribute('href') === '#officialShop' &&
      verified[0].closest('button').getAttribute('aria-label')?.includes('Official TeleOS shop')
  })
  await click('shops')
  await until(contents, function unchecked() {
    const trust = document.querySelector('[data-id="gameTrust"]')
    const info = document.querySelector('.sourceIdentity')
    return info?.textContent.includes('Review each game') && trust?.getAttribute('aria-checked') === 'false' &&
      !!document.querySelector('[data-id="removeGallery"]') && info && info.clientHeight >= info.scrollHeight
  })
  await paint(contents, 'galleryAccess')
  await remove()
  await sent('home')
}

module.exports = { verifyMembership }
