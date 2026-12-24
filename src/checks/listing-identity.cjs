'use strict'
const assert = require('node:assert/strict')
const { until } = require('./renderer.cjs')
const { publicTree } = require('./public-source.cjs')
const { releaseInfo } = require('../updates/manifest.cjs')
const { lookupEntry, rollingEntry, shopEntry } = require('../runtime/shops.cjs')

const source = 'https://github.com/example/highlands'
const origin = { source, owner: '888', repository: '889', branch: 'main', commit: 'b'.repeat(40) }
const game = 'example.ascent', pad = 'example.summit'
const address = 'https://github.com/example/ascent'
const profile = 'https://github.com/example/summit'
const commit = '3'.repeat(40)

function service() {
  const catalog = Buffer.from('<shop format="1"><id>example.highlands</id><name>Highlands</name>' +
    '<publisher>Example</publisher><version>1.0</version><description>Mountain journeys</description>' +
    '<collection name="Trails"><controller><repository>' + profile + '</repository><commit>' + commit +
    '</commit></controller><cartridge><repository>' + address + '</repository></cartridge></collection></shop>')
  const inputs = Buffer.from('<controller schema="1" id="' + pad + '" name="Summit Pad" version="1.0" ' +
    'driver="gamecontroller" layout="standard"><match vendor="Summit Example"/><axes rightY="-rightY"/></controller>')
  const xml = Buffer.from('<cartridge schema="1" id="' + game + '"><title>Final Ascent</title><version>1.0</version>' +
    '<runtime type="web"/><updatePolicy>commit</updatePolicy></cartridge>')
  const requests = [], downloads = []
  function snapshot(revision, files) {
    const tree = publicTree(files)
    return { revision, head: revision, index: () => tree, recheck: () => revision,
      file(name, limit) { return tree.verify(name, files.get(name), limit) },
      gameFile(name) { downloads.push(name); return files.get(name) } }
  }
  return { requests, downloads, branch: 'main',
    shop(spec) {
      assert.equal(spec.source, source)
      return { ...snapshot(origin, new Map([['TeleOS-Shop.xml', catalog]])),
        discovered: { id: 'example.highlands', policy: 'version' } }
    },
    mapping(spec) {
      requests.push(spec.source)
      assert.equal(spec.source, profile)
      assert.equal(spec.pin, commit)
      return snapshot({ source: profile, owner: '888', repository: '911', branch: 'main', commit },
        new Map([['Controller.xml', inputs]]))
    },
    game(spec) {
      requests.push(spec.source)
      assert.equal(spec.source, address)
      const revision = { source: address, owner: '888', repository: '914', branch: this.branch, commit: '4'.repeat(40) }
      return { ...snapshot(revision, new Map([['cartridge.xml', xml],
        ['index.html', Buffer.from('<!doctype html><title>Ascent</title><p>On the ridge</p>')]])),
        discovered: releaseInfo('game', xml) }
    } }
}

async function verifyListingIdentity(desktop, { paint }) {
  const { menu, management, contents } = desktop
  const { repositories, catalogChecks: checks, shops } = menu
  const registry = management.library.public
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !registry.reader && !registry.size &&
    !checks.reader && !repositories.reader)
  const api = service()
  const send = key => desktop.dispatch(key)
  const click = key => send('click-' + key)
  const preview = async (url, rolling) => {
    const before = api.requests.length
    await click('catalogPreview')
    assert.equal(menu.layer.key, 'catalogReview')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.rolling, rolling)
    assert.deepEqual(menu.layer.sources.map(row => row.source), [url])
    assert.equal(before, api.requests.length)
    await click(menu.layer.action)
    await checks.finished
    assert.equal(menu.layer.key, 'listing')
    assert.equal(api.requests.length, before + 1)
    assert.equal(api.requests.at(-1), url)
    assert.deepEqual(api.downloads, [])
  }
  registry.reader = api.shop
  checks.reader = api.mapping
  repositories.reader = api.game.bind(api)
  await send('shop')
  await click('shops')
  await click('githubShop')
  repositories.submit(menu.layer.editor, source)
  for (const label of ['Check Source', 'Add Shop']) {
    assert.equal(menu.layer.model?.button, label)
    await click(menu.layer.action)
    await repositories.finished
  }
  assert.equal(menu.shop.id, 'example.highlands', menu.toast)
  await click('store-' + shops.index)
  await click('item-1')
  assert.ok(lookupEntry(menu.shop, shops.selected))
  assert.deepEqual(checks.review.sources.map(row => row.source), [source])
  assert.equal(shops.selected.packageID, undefined)
  await click('wish')
  await click('catalogPreview')
  await send('back')
  assert.deepEqual(api.requests, [])
  await preview(address, true)
  assert.equal(shops.selected.id, game, menu.layer.previewMessage)
  assert.equal(shops.card.label, 'Final Ascent', menu.layer.previewMessage)
  assert.equal(shopEntry(menu.shop, shops.selected), undefined)
  assert.ok(rollingEntry(menu.shop, shops.selected))
  assert.ok(shops.data.wishlist.contains(menu.shop, shops.selected))
  assert.ok(shops.matches.some(match => match.listing === shops.selected))
  assert.deepEqual(checks.review.sources.map(row => row.source), [source])
  await until(contents, function identity() {
    return document.body.textContent.includes('Final Ascent') && document.body.textContent.includes('Saved preview') &&
      document.querySelector('[data-id="wish"]')?.textContent.includes('Remove from Wishlist')
  })
  await paint(contents, 'identityPreview')
  await send('back')
  assert.equal(menu.layer.focus, 'item-1')
  checks.previews.clear()
  await send('select')
  assert.equal(shops.card.label, 'Final Ascent')
  api.branch = 'alternate'
  const accepted = menu.shop
  await preview(address, true)
  assert.equal(menu.shop, accepted)
  assert.match(menu.layer.previewMessage, /Couldn’t verify/)
  assert.equal(shops.card.label, 'Final Ascent')
  api.branch = 'main'
  await click('wish')
  assert.ok(!shops.data.wishlist.contains(menu.shop, shops.selected))
  await send('back')
  await click('item-0')
  await preview(profile, false)
  assert.equal(shops.selected.packageID, pad, menu.layer.previewMessage)
  assert.equal(shops.card.label, 'Summit Pad', menu.layer.previewMessage)
  assert.equal(shopEntry(menu.shop, shops.selected).identity.repository, '911')
  assert.deepEqual(checks.review.sources.map(row => row.source), [source, profile])
  assert.equal(shops.data.arrivals(menu.shop).length, 0)
  registry.reader = checks.reader = repositories.reader = null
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
  menu.shelf()
}

module.exports = { verifyListingIdentity }
