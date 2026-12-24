'use strict'
const assert = require('node:assert/strict')
const { until } = require('./renderer.cjs')
const { games, picture, transport } = require('./listing.cjs')
const { publicTree } = require('./public-source.cjs')
const { gallerySeed, shopRevision } = require('../runtime/shops.cjs')

const address = 'https://github.com/example/coastline'
const id = 'example.coastline'
const revision = { source: address, owner: '410', repository: '412', branch: 'main', commit: 'd'.repeat(40) }

function catalog(listings = games[4].xml, version = '1.0') {
  const chosen = version === '1.0' ? revision : { ...revision, commit: 'e'.repeat(40) }
  const xml = '<shop format="1"><id>' + id + '</id><name>Coastline</name><publisher>Shore Studio</publisher>' +
    '<version>' + version + '</version><description>Independent games from the coast.</description>' +
    '<theme><logo>Coast.png</logo><accentColor>#FFBC72</accentColor></theme>' +
    '<collection name="After sunset">' + listings + '</collection></shop>'
  const files = new Map([['TeleOS-Shop.xml', Buffer.from(xml)], ['Coast.png', picture(160, 160)]])
  const tree = publicTree(files)
  const reads = [], requests = []
  const reader = async ({ source, current }, signal) => {
    assert.equal(source, address)
    requests.push(current)
    return { revision: chosen, discovered: { id, policy: 'version' }, file(name, limit) {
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
    assert.equal(menu.layer.key, 'publicShop')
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
    return list && (banner.hidden || banner.getBoundingClientRect().top > list.getBoundingClientRect().bottom) &&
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
  await click('catalogChecks')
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
  checks.reader = null
  await send('back')
  await send('back')
  assert.equal(menu.layer.key, 'publicShop')
  await click('gameTrust')
  assert.equal(menu.layer.focus, 'back')
  await click(menu.layer.action)
  assert.ok(shops.trust.trusted(menu.shop))
  const original = menu.shop
  await remove()
  assert.ok(!shops.trust.trusted(original))
  library.reader = api.reader
  await click('shops')
  await add()
  assert.notEqual(menu.shop, original)
  await manage()
  await remove()
  await send('home')
  return { publicShop: true, publicRemoval: true, freshTrust: true, publicRefresh: true, publicPreview: true }
}

module.exports = { verifyPublicShop }
