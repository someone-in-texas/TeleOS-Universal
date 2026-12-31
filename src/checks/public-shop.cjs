'use strict'
const assert = require('node:assert/strict')
const { until, read } = require('./renderer.cjs')
const { games, picture, transport } = require('./listing.cjs')
const { publicTree } = require('./public-source.cjs')
const { gallerySeed, shopRevision } = require('../runtime/shops.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { publicSlots } = require('../runtime/shop-permissions.cjs')

const address = 'https://github.com/example/coastline'
const id = 'example.coastline'
const revision = { source: address, owner: '410', repository: '412', branch: 'main', commit: 'd'.repeat(40) }

function catalog(listings = games[4].xml, version = '1.0', moves) {
  const chosen = version === '1.0' ? revision : { ...revision, commit: (moves ? 'f' : 'e').repeat(40) }
  const xml = '<shop format="1"><id>' + id + '</id><name>Coastline</name><publisher>Shore Studio</publisher>' +
    '<version>' + version + '</version><description>Independent games from the coast.</description>' +
    '<theme><logo>Coast.png</logo><accentColor>#FFBC72</accentColor></theme>' +
    '<collection name="After sunset">' + listings + '</collection></shop>'
  const files = new Map([['TeleOS-Shop.xml', Buffer.from(xml)], ['Coast.png', picture(160, 160)]])
  if (moves) files.set('TeleOS-Source-Moves.xml', Buffer.from(moves))
  const tree = publicTree(files)
  const reads = [], requests = []
  const reader = async ({ source, current }, signal) => {
    assert.equal(source, address)
    requests.push(current)
    return { revision: chosen, index: () => tree, discovered: { id, policy: 'version' }, file(name, limit) {
      reads.push(name)
      return tree.verify(name, files.get(name), limit)
    }, recheck() { signal.throwIfAborted(); return chosen } }
  }
  return { reader, requests, reads }
}

async function verifyPublicShop(desktop, { paint, keys, changed }) {
  const { contents, menu, management } = desktop
  const { repositories, shops } = menu
  const library = management.library.public
  const api = catalog()
  assert.ok(desktop.smoke && !library.reader && !library.size && !desktop.live)
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const installable = !!desktop.library.channels.mark
  const game = games[4], { software } = menu
  const record = () => receipts(desktop.storage).get(game.id)
  const inventory = () => software.items.find(item => item.id === game.id)
  const choose = async () => {
    assert.equal(menu.layer.key, 'packageReview', menu.toast)
    assert.ok(!desktop.capture.permitted())
    await click(menu.layer.action)
    await menu.packages.finished
  }
  const add = async () => {
    const count = api.requests.length
    await click('githubShop')
    await until(contents, function shopAddress() {
      return document.activeElement?.id === 'repositoryURL' && document.body.textContent.includes('Add Shop from GitHub')
    })
    await contents.insertText(address)
    keys(contents, 'Enter')
    await changed(function reviewShopURL() { return menu.layer?.key === 'repositoryReview' })
    assert.equal(api.requests.length, count)
    assert.equal(menu.layer.focus, 'back')
    await click(menu.layer.action)
    await repositories.finished
    assert.equal(menu.layer.model?.button, 'Add Shop')
    assert.equal(menu.layer.focus, 'back')
    await until(contents, function shopDetails() {
      return document.activeElement?.dataset.id === 'back' && document.body.textContent.includes('Owner ID 410')
    })
    if (!count) await paint(contents, 'shopSource')
    await click(menu.layer.action)
    await repositories.finished
    assert.equal(menu.layer.key, 'shop')
    assert.equal(shopRevision(menu.shop).source, address)
    assert.equal(gallerySeed(menu.shop), undefined)
    assert.equal(shops.trust.trusted(menu.shop), false)
    assert.equal(api.requests.length, count + 2)
  }
  const manage = async () => {
    await click('shops')
    await click('managePublic-0')
    assert.equal(menu.layer.key, 'shops')
    assert.equal(menu.layer.kind, 'public')
    assert.ok(!desktop.capture.permitted())
  }
  const remove = async () => {
    assert.ok(!management.confirm)
    library.reader = null
    let prompts = 0
    management.confirm = async prompt => {
      prompts++
      assert.ok(prompt.detail.includes(address) && prompt.defaultId === 0)
      return { response: 1 }
    }
    await click('removePublicShop')
    management.confirm = null
    assert.equal(prompts, 1)
    assert.equal(menu.layer.key, 'shop')
    assert.equal(library.size, 0)
  }

  library.reader = api.reader
  menu.shelf()
  await send('shop')
  await click('shops')
  await add()
  assert.deepEqual(api.reads, ['TeleOS-Shop.xml', 'Coast.png'])
  await until(contents, function publicCard() {
    const banner = document.getElementById('message')
    const list = document.querySelector('.storeList')
    return list && !document.querySelector('.galleryLights') &&
      (banner.hidden || banner.getBoundingClientRect().top > list.getBoundingClientRect().bottom) &&
      [...document.querySelectorAll('.storeCard')].some(el =>
      el.textContent.includes('Coastline') && el.textContent.includes('Public GitHub shop'))
  })
  await paint(contents, 'publicShop')
  await manage()
  assert.equal(menu.items.find(row => row.key === 'gameTrust').checked, false)
  await until(contents, function manageShop() {
    return document.body.textContent.includes('github.com/example/coastline') &&
      document.querySelector('[data-id="gameTrust"]') !== null
  })
  await paint(contents, 'shopAccess')
  const checks = menu.catalogChecks
  const packages = transport(menu.shop)
  const refreshed = catalog(games[4].xml + games[3].xml, '1.1')
  assert.ok(!checks.reader && !checks.schedule.enabled)
  checks.reader = packages.reader
  library.reader = refreshed.reader
  await click('openStore-' + shops.index)
  const before = menu.shop
  await send('close')
  assert.equal(menu.layer.key, 'catalogChecks')
  assert.equal(checks.store.shop, before)
  assert.deepEqual(refreshed.requests, [])
  await click('catalogDaily')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(menu.layer.sources.map(row => row.source), [address, games[4].source])
  assert.deepEqual(refreshed.requests, [])
  await click(menu.layer.action)
  await checks.finished
  assert.equal(checks.status, 'Sources changed', checks.message)
  assert.equal(menu.shop.version, '1.1')
  assert.equal(shops.data.arrivals(menu.shop).length, 1)
  assert.equal(packages.requests.length, 0)
  await click('catalogDaily')
  assert.equal(checks.status, 'Off')
  await send('back')
  assert.equal(menu.layer.key, 'browseShop')
  assert.equal(menu.layer.focus, 'item-0')
  assert.equal(menu.view().panel.shop.cards[1].status, 'New')
  assert.ok(!shops.positions.has(before))
  await send('right')
  assert.equal(menu.layer.focus, 'item-1')
  await send('left')
  await send('back')
  assert.equal(menu.layer.key, 'shops')
  assert.equal(menu.layer.kind, 'public')
  if (installable) {
    assert.equal(menu.packages.status().enabled, false)
    await click('pkgEnable')
    assert.equal(menu.layer.model.fields[0].source, address)
    await choose()
    await choose()
    assert.equal(menu.packages.status().enabled, true)
  }
  await click('openStore-' + shops.index)
  await click('item-0')
  assert.equal(shops.selected.id, games[4].id)
  await click('catalogPreview')
  assert.deepEqual(menu.layer.sources.map(row => row.source), [games[4].source])
  await click(menu.layer.action)
  await checks.finished
  assert.equal(shops.card.preview?.log, 'A longer evening')
  assert.deepEqual(packages.downloads, [])
  assert.equal(packages.requests.length, 1)
  if (installable) {
    await click('pkgApprove')
    await choose()
    assert.equal(menu.layer.checked, false)
    await click(menu.layer.toggle)
    await choose()
    assert.equal(menu.packages.status(shops.selected).saved, true)
    assert.deepEqual(packages.downloads, [])
    await click('pkgInstall')
    assert.equal(menu.layer.model.fields[0].source, address)
    await choose()
    assert.equal(menu.layer.checked, false)
    assert.equal(menu.layer.focus, 'back')
    assert.ok(menu.layer.model.fields.some(row => row.source === address))
    await click(menu.layer.toggle)
    await choose()
    assert.equal(menu.layer.key, 'listing', menu.toast)
    assert.equal(record().shopKey, menu.shop.key)
    assert.equal(inventory().pin.source, address)
    assert.ok(menu.items.some(row => row.key === 'play'))
  }
  checks.reader = null
  await send('back')
  await send('back')
  assert.equal(menu.layer.key, 'shops')
  assert.equal(menu.layer.kind, 'public')
  await click('gameTrust')
  assert.equal(menu.layer.focus, 'back')
  await click(menu.layer.action)
  assert.ok(shops.trust.trusted(menu.shop))
  const original = menu.shop
  const slots = publicSlots(shopRevision(original))
  await remove()
  assert.ok(!shops.trust.trusted(original))
  for (const key of Object.values(slots)) assert.equal(desktop.storage.values[key], undefined)
  if (installable) {
    assert.equal(inventory(), undefined)
    assert.equal(record().shopKey, original.key)
    if (shops.gallery) {
      const duplicate = shops.gallery.items[game.id]
      assert.equal(duplicate.repository, game.source)
      assert.equal(duplicate.commit, game.commit)
      assert.equal(menu.packages.update(duplicate, shops.gallery), undefined)
    }
    assert.ok(software.issues.some(row => row.includes(game.title)))
    menu.shelf(game.id)
    await send('select')
    await until(desktop.live.game.contents, function standalone() {
      return TeleOS.id === 'example.painter' && document.body.textContent.includes('Installation test 1.1')
    })
    await read(desktop.live.game.contents, function save() { localStorage.setItem('canvas', '7') })
    await desktop.stop()
    menu.shelf()
    await send('shop')
  }
  library.reader = api.reader
  await click('shops')
  await add()
  assert.notEqual(menu.shop, original)
  await manage()
  if (installable) {
    assert.equal(menu.packages.status().enabled, false)
    assert.equal(inventory().pin.source, address)
    const update = { commit: 'a'.repeat(40), version: '2.0' }
    const api = transport(menu.shop, new Map([[game.id, update]]))
    const latest = catalog(game.xml.replace(game.commit, update.commit), '2.0')
    library.reader = latest.reader
    checks.reader = api.reader
    await click('catalogChecks')
    await click('catalogOnce')
    await click(menu.layer.action)
    await checks.finished
    assert.equal(inventory().pin.offered, update.commit, checks.message)
    assert.equal(api.requests[0].previous, game.commit)
    await send('home')
    await send('settings')
    await click('category-updates')
    await click('updates')
    await click('updItem-' + software.items.indexOf(inventory()))
    await click('updCheck')
    assert.deepEqual(menu.view().panel.sources.map(row => row.source), [address, game.source])
    await click(menu.layer.action)
    await changed(() => !software.busy)
    assert.equal(software.detail(inventory()).pending?.version, '2.0')
    assert.deepEqual(api.downloads, [])
    await click('updInstall')
    assert.equal(menu.shop.key, original.key)
    assert.equal(menu.layer.model.fields[0].source, address)
    await choose()
    assert.equal(menu.layer.checked, false)
    await click(menu.layer.toggle)
    await choose()
    assert.equal(record().version, '2.0', menu.toast)
    assert.equal(record().shopKey, original.key)
    if (shops.gallery) assert.equal(menu.packages.update(shops.gallery.items[game.id], shops.gallery), undefined)
    assert.equal(inventory().previous, '1.1')
    checks.reader = null
    await send('home')
    await send('shop')
    await manage()
  }
  await require('./source-review.cjs').verifySourceReview(desktop,
    { catalog, choose, record, inventory, installable, changed, paint, manage })
  await remove()
  await send('home')
  if (installable) {
    assert.equal(inventory(), undefined)
    menu.shelf(game.id)
    await send('select')
    // A source or installation review must never preapprove network access.
    assert.equal(menu.layer.key, 'gameAccess')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(desktop.live, null)
    await click(menu.layer.offline)
    await until(desktop.live.game.contents, function standaloneAgain() {
      return TeleOS.id === 'example.painter' && localStorage.getItem('canvas') === '7' &&
        document.body.textContent.includes('Installation test 3.0')
    })
    await desktop.stop()
    menu.shelf()
  }
  await require('./gallery-membership.cjs').verifyMembership(desktop, { paint, keys, changed })
  const folderPad = await require('./folder-shop.cjs').verifyFolderShop(desktop, { paint, changed })
  const linkedUpdate = await require('./listing-identity.cjs').verifyListingIdentity(desktop, { paint, changed })
  return { galleryMembership: true, publicShop: true, publicRemoval: true, freshTrust: true, publicRefresh: true,
    publicPreview: true, sourceReview: true, identityPreview: true, linkedUpdate, folderGame: true, folderMapping: true, folderPad,
    publicInstall: installable, publicUpdate: installable }
}

module.exports = { verifyPublicShop }
