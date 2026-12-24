'use strict'
const assert = require('node:assert/strict')
const { until, read } = require('./renderer.cjs')
const { receipts } = require('../updates/receipts.cjs')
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
  return { requests, downloads, branch: 'main', commit: '4'.repeat(40),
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
      const revision = { source: address, owner: '888', repository: '914', branch: this.branch, commit: this.commit }
      const note = this.commit.startsWith('4') ? 'On the ridge' : 'At the summit'
      return { ...snapshot(revision, new Map([['cartridge.xml', xml],
        ['index.html', Buffer.from('<!doctype html><title>Ascent</title><p>' + note + '</p>')]])),
        discovered: releaseInfo('game', xml) }
    } }
}

async function verifyListingIdentity(desktop, { paint, changed }) {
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
    const downloads = api.downloads.length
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
    assert.equal(api.downloads.length, downloads)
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
      document.querySelector('[data-action="click-wish"][aria-pressed=true]')?.getAttribute('aria-label') ===
        'Remove from Wishlist'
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
  const linked = !!desktop.library.channels.mark
  if (linked) await installLinked(desktop, { api, send, click, paint, changed, preview })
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
  if (linked) {
    const item = menu.software.items.find(item => item.id === game)
    assert.equal(item.source, address)
    assert.ok(item.direct && !item.pin)
    assert.equal(item.previous, '1.0')
    menu.shelf(game)
    await send('select')
    await until(desktop.live.game.contents, function retained() {
      return TeleOS.id === 'example.ascent' && localStorage.getItem('distance') === '1200' &&
        document.body.textContent.includes('At the summit')
    })
    await desktop.stop()
  }
  menu.shelf()
  return linked
}

async function installLinked(desktop, { api, send, click, paint, changed, preview }) {
  const { menu, contents, storage } = desktop
  const { shops, packages } = menu
  const virtual = desktop.controllers.mode === 'virtual'
  const record = () => receipts(storage).get(game)
  const confirm = async () => {
    assert.equal(menu.layer.key, 'packageReview', menu.toast)
    await click(menu.layer.action)
    await packages.finished
  }
  const listing = async () => {
    await send('home')
    await send('shop')
    await click('store-' + shops.stores.findIndex(shop => shop.id === 'example.highlands'))
    await click('item-1')
    assert.equal(shops.selected.id, game)
    assert.ok(!menu.items.some(row => row.key === 'pkgApprove'))
  }
  const review = async updating => {
    await click(updating ? 'pkgUpdate' : 'pkgInstall')
    assert.ok(menu.layer.model?.fields.some(row => row.source === address), menu.toast)
    await confirm()
    assert.equal(menu.layer.key, 'packageReview', menu.toast)
    assert.ok(menu.layer.model.fields.some(row => row.source === 'Selected repository'))
    assert.equal(menu.layer.checked, false)
    assert.equal(menu.layer.focus, 'back')
    if (updating) assert.match(menu.layer.model.detail, /4444444 → 5555555/)
  }
  await listing()
  await review(false)
  await until(contents, function reviewSource() {
    return document.querySelector('.updateSources')?.textContent.includes('Selected repository') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'linkedReview')
  await send('back')
  await review(false)
  await click(menu.layer.toggle)
  api.commit = '6'.repeat(40)
  await confirm()
  assert.equal(menu.layer.key, 'listing')
  assert.deepEqual(api.downloads, [])
  assert.ok(!record())
  api.commit = '4'.repeat(40)
  if (virtual) {
    await send('home')
    await send('shop')
    await click('shops')
    await click('managePublic-0')
    await click('gameTrust')
    await click(menu.layer.action)
    assert.ok(shops.trust.trusted(menu.shop))
    await listing()
    await require('./package-pad.cjs').trustedFolder(desktop, changed)
  } else {
    await review(false)
    await click(menu.layer.toggle)
    await confirm()
  }
  assert.equal(record()?.channel, 'repository', menu.toast)
  assert.equal(record().commit, api.commit)
  assert.equal(record().shopKey, undefined)
  assert.equal(record().source, address)
  assert.deepEqual(api.downloads, ['index.html'])
  await send('home')
  menu.shelf(game)
  await send('select')
  await until(desktop.live.game.contents, function launched() {
    return TeleOS.id === 'example.ascent' && document.body.textContent.includes('On the ridge')
  })
  await read(desktop.live.game.contents, function checkpoint() { localStorage.setItem('distance', '1200') })
  await desktop.stop()
  menu.shelf()
  await listing()
  assert.ok(!menu.items.some(row => row.key === 'pkgUpdate'))
  api.commit = '5'.repeat(40)
  await preview(address, true)
  assert.equal(menu.layer.focus, 'shopAbout')
  assert.equal(packages.update(shops.selected)?.commit, '4'.repeat(40), menu.layer.previewMessage)
  const beforeAbout = api.requests.length
  await click('shopAbout')
  assert.ok(menu.layer.pages.flat().includes('Updates follow your developer channel.'))
  await send('back')
  assert.equal(api.requests.length, beforeAbout)
  assert.ok(menu.items.some(row => row.key === 'pkgUpdate'))
  assert.deepEqual(shops.shelves.find(shelf => shelf.key === 'filter/updates')?.ids, [game])
  if (virtual) await require('./package-pad.cjs').linkedUpdate(desktop, changed, paint)
  else {
    await review(true)
    await until(contents, function updating() {
      return document.body.textContent.includes('4444444 → 5555555')
    })
    await paint(contents, 'linkedUpdate')
    await click(menu.layer.toggle)
    await confirm()
  }
  assert.equal(record().commit, api.commit, menu.toast)
  assert.equal(record().channel, 'repository')
  assert.equal(record().shopKey, undefined)
  assert.deepEqual(api.downloads, ['index.html', 'index.html'])
  assert.ok(!menu.items.some(row => row.key === 'pkgUpdate'))
  assert.ok(!shops.shelves.some(shelf => shelf.key === 'filter/updates'))
}

module.exports = { verifyListingIdentity }
