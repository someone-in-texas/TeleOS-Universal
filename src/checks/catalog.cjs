'use strict'
const assert = require('node:assert/strict')
const { until } = require('./renderer.cjs')
const { seed } = require('../packages/gallery.cjs')
const { openHome } = require('../runtime/cartridge.cjs')
const { LocalShops } = require('../runtime/local-shops.cjs')
const { gallerySeed, galleryStore } = require('../runtime/shops.cjs')

async function verifyCatalog(desktop, paint, keys, changed) {
  const { menu, contents, catalog, storage } = desktop
  const checks = menu.catalogChecks
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !menu.full)
  if (!catalog?.shop) {
    assert.ok(!checks.included && !checks.reader && !menu.shops.gallery)
    return { catalogRefresh: false }
  }
  assert.ok(!checks.reader && !checks.busy && !checks.schedule.enabled)
  const bundled = menu.shops.gallery
  assert.equal(gallerySeed(bundled).commit, seed.commit)
  const requests = []
  const { listings, verifyPreviews } = require('./listing.cjs')
  const next = 'd'.repeat(40)
  const xml = Buffer.from('<shop format="1"><id>' + seed.id + '</id><name>Test Shelf</name>' +
    '<publisher>TeleOS</publisher><version>1.3.0</version><description>Example</description>' +
    '<collection name="One">' + listings + '</collection></shop>')
  let mode = 'wait'
  checks.reader = async (source, signal) => {
    requests.push({ source, signal })
    assert.equal(source.kind, 'shop')
    assert.equal(source.source, seed.source)
    if (mode === 'wait') {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
    if (mode === 'fail') throw new Error('Unavailable')
    const revision = { ...seed, commit: mode === 'same' ? seed.commit : next }
    return { ...require('./public-source.cjs').catalogFiles(desktop, revision, xml),
      recheck() { signal.throwIfAborted(); return revision } }
  }
  const send = key => desktop.dispatch(key)
  await send('shop')
  await send('click-shops')
  await send('click-catalogChecks')
  assert.equal(menu.layer.focus, 'catalogOnce')
  await send('select')
  const stale = menu.layer.action
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!desktop.capture.permitted())
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'catalogChecks')
  await send('click-catalogOnce')
  await send('click-' + stale)
  assert.equal(requests.length, 0)
  await until(contents, function sixSources() {
    const sources = document.querySelectorAll('.updateSources li')
    return sources.length === 6 && sources[0].textContent.includes('TeleOS-Game-Gallery') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'catalogReview')
  keys(contents, 'PageDown')
  await until(contents, function reachSources() {
    return document.querySelector('.description')?.scrollTop > 0 && document.activeElement?.dataset.id === 'back'
  })
  keys(contents, 'PageUp')
  await until(contents, function reviewTop() { return document.querySelector('.description')?.scrollTop === 0 })
  await send('click-' + menu.layer.action)
  assert.ok(checks.busy)
  assert.equal(menu.layer.focus, 'catalogStop')
  await send('select')
  await checks.finished
  assert.ok(requests[0].signal.aborted && !catalog.checked)
  mode = 'same'
  await send('click-catalogDaily')
  assert.equal(menu.layer.focus, 'back')
  await send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(checks.status, 'On')
  assert.equal(catalog.shop, bundled)
  assert.ok(catalog.checked)
  assert.doesNotMatch(JSON.stringify(storage.values.galleryChecks), /github|TeleOS/i)
  await until(contents, function dailyEnabled() {
    return document.querySelector('[data-id="catalogDaily"]')?.getAttribute('aria-pressed') === 'true'
  })
  await paint(contents, 'catalogChecks')
  mode = 'new'
  await send('click-catalogOnce')
  await send('click-' + menu.layer.action)
  await checks.finished
  const current = menu.shops.gallery
  assert.equal(current.name, 'Test Shelf')
  assert.equal(checks.status, 'Sources changed')
  assert.equal(gallerySeed(current).commit, next)
  assert.ok(!menu.shops.positions.has(bundled) && menu.shops.trust.trusted(current))
  await send('click-catalogDaily')
  assert.equal(checks.status, 'Off')
  mode = 'fail'
  await send('click-catalogOnce')
  await send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(requests.length, 4)
  assert.equal(requests.at(-1).source.previous, next)
  assert.match(checks.message, /unchanged/)
  assert.equal(menu.shops.gallery, current)
  assert.ok(menu.shops.trust.trusted(current))
  await send('back')
  assert.ok(menu.view().panel.manager.stale)
  await send('click-discover')
  await until(contents, function savedTile() {
    return !document.querySelector('.shopBadge, .storeCard .verified, use[href="#officialShop"]') &&
      [...document.querySelectorAll('.storeCard')]
        .some(tile => tile.textContent.includes('Test Shelf') && tile.textContent.includes('Saved catalog'))
  })
  await send('click-store-0')
  await until(contents, function offlineShelf() {
    return document.querySelector('.shopMessage.stale')?.textContent === 'Showing saved catalog' &&
      !document.querySelector('.shopBadge, .galleryLights') && !!document.querySelector('.customArt .shopCard')
  })
  await send('click-checkShop')
  checks.reader = null
  const home = openHome(desktop.root, menu.target)
  const copies = new LocalShops(home, storage)
  await copies.open()
  try {
    const restored = galleryStore(copies, storage)
    assert.ok(!restored.blocked)
    assert.equal(gallerySeed(restored.shop).commit, next)
    assert.deepEqual(restored.shop, current)
  } finally { copies.close() }
  const { verifyExports } = require('./public-install.cjs')
  return { catalogRefresh: true, ...await verifyPreviews(desktop, { paint, changed }),
    ...await verifyExports(desktop, { paint, keys, changed }) }
}

module.exports = { verifyCatalog }
