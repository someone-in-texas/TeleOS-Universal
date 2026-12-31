'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { receipts } = require('../updates/receipts.cjs')
const { gallerySeed } = require('../runtime/shops.cjs')
const { transport, games, pad, listings } = require('./listing.cjs')
const { until, read } = require('./renderer.cjs')

const game = games[0]
const changes = new Map([
  [game.id, { version: '1.3', https: true, commit: '7'.repeat(40), extra: '<updatePolicy>version</updatePolicy>' }],
  [pad.id, { version: '1.4', commit: '8'.repeat(40) }]
])

async function advance(desktop, specs, newer) {
  const { menu } = desktop
  const checks = menu.catalogChecks
  const old = menu.shops.gallery
  const original = gallerySeed(old)
  const api = transport(old, specs)
  const revision = { ...original, commit: (newer ? 'f' : 'e').repeat(40) }
  let items = listings
  for (const item of [game, pad]) items = items.replace(item.commit, specs.get(item.id).commit)
  const xml = Buffer.from('<shop format="1"><id>' + original.id + '</id><name>Test Shelf</name>' +
    '<publisher>TeleOS</publisher><version>' + (newer ? '1.5.0' : '1.4.0') + '</version>' +
    '<description>Example</description><collection name="One">' + items + '</collection></shop>')
  checks.reader = async (source, signal) => {
    if (source.kind !== 'shop') return api.reader(source, signal)
    assert.equal(source.previous, original.commit)
    return { ...require('./public-source.cjs').catalogFiles(desktop, revision, xml),
      recheck() { signal.throwIfAborted(); return revision } }
  }
  for (const key of ['home', 'shop', 'click-shops', 'click-catalogChecks', 'click-catalogOnce']) {
    await desktop.dispatch(key)
  }
  await desktop.dispatch('click-' + menu.layer.action)
  await checks.finished
  const updated = menu.shops.gallery
  assert.equal(gallerySeed(updated).commit, revision.commit, checks.message)
  assert.equal(api.downloads.length, 0)
  assert.equal(api.requests.length, newer ? 1 : 2)
  const next = transport(updated, specs)
  checks.reader = next.reader
  return next
}

function recovery(root, previous, record) {
  const names = fs.readdirSync(root).filter(name => name.startsWith('.teleos-recovery-'))
  assert.equal(names.length, 1)
  const folder = path.join(root, names[0])
  const data = JSON.parse(fs.readFileSync(path.join(folder, '.receipts.json'), 'utf8'))
  assert.deepEqual(data.before.receipt, previous)
  assert.deepEqual(data.after.receipt, record)
  const file = path.join(folder, previous.folder, previous.xmlOnly ? 'Controller.xml' : 'cartridge.xml')
  assert.ok(fs.readFileSync(file, 'utf8').includes(previous.version))
  return path.dirname(file)
}

async function notice(desktop, api, target, version, changed, paint) {
  const { menu, contents } = desktop
  const software = menu.software
  const index = software.items.findIndex(item => item.id === target.id)
  assert.ok(index >= 0, software.issues.join(' '))
  assert.equal(software.detail(software.items[index]).pending, null)
  const click = key => desktop.dispatch('click-' + key)
  await desktop.dispatch('home')
  await desktop.dispatch('settings')
  await click('category-updates')
  await click('updates')
  await click('updItem-' + index)
  const selected = menu.layer.item
  assert.equal(selected.pin.source, gallerySeed(menu.shops.gallery).source)
  assert.equal(selected.commit, target.commit)
  const count = api.requests.length
  await click('updCheck')
  assert.equal(menu.layer.key, 'updateReview')
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(menu.view().panel.sources.map(row => row.source), [selected.pin.source, target.source])
  assert.equal(api.requests.length, count)
  await click(menu.layer.action)
  await changed(() => !software.busy)
  assert.equal(software.detail(selected).pending?.version, version)
  assert.equal(software.detail(selected).automatic, false)
  assert.deepEqual(api.requests.slice(count).map(req => req.kind), ['shop', selected.kind])
  assert.equal(api.downloads.length, 0)
  assert.equal(menu.layer.key, 'updateItem')
  if (target === pad) {
    await until(contents, function offer() {
      return document.querySelector('#panelTitle')?.textContent === 'Trail Pad' &&
        document.querySelector('.description')?.textContent.includes('Update to 1.4') &&
        !document.querySelector('[data-id="updInstall"]')?.disabled
    })
    await paint(contents, 'shopOffer')
    const size = api.requests.length
    await desktop.dispatch('click-updInstall', true)
    assert.equal(menu.layer.key, 'updateItem')
    assert.equal(api.requests.length, size)
    await click('updInstall')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.key, 'packageReview')
    assert.equal(menu.shops.selected.id, target.id)
    assert.ok(menu.browsing && !desktop.capture.permitted())
    assert.equal(api.requests.length, size)
  }
}

async function verifyUpdates(desktop, { changed, listing, choose, paint, virtual }) {
  const { menu, contents, storage, library } = desktop
  const click = key => desktop.dispatch('click-' + key)
  const book = receipts(storage)
  const api = await advance(desktop, changes, false)
  await notice(desktop, api, game, '1.3', changed, paint)
  await click('updMute')
  await notice(desktop, api, pad, '1.4', changed, paint)
  assert.ok(!menu.packages.status(menu.shops.selected).saved)
  assert.ok(!menu.items.some(item => item.key === 'pkgApprove'))
  await choose()
  const review = menu.layer
  assert.equal(review.focus, 'back')
  assert.equal(review.checked, false)
  await until(contents, function mapping() {
    return document.querySelector('#panelTitle')?.textContent === 'Update this mapping?' &&
      document.querySelector('.byline')?.textContent.includes('v1.2 → v1.4') &&
      document.querySelector('.choice[role="checkbox"]')?.getAttribute('aria-checked') === 'false'
  })
  await paint(contents, 'mappingUpdate')
  await click(review.action)
  assert.equal(menu.layer, review)
  await click(review.toggle)
  await choose()
  const mapping = receipts(storage).get(pad.id)
  assert.equal(mapping.version, '1.4')
  assert.equal(menu.home.profiles.find(profile => profile.id === pad.id).version, '1.4')
  const previous = recovery(storage.controllerFolder(), book.get(pad.id), mapping)
  assert.deepEqual(fs.readdirSync(previous), ['Controller.xml'])
  assert.equal(library.channels.read(previous), 'pinned')
  assert.equal(api.downloads.length, 0)
  await desktop.dispatch('back')
  assert.equal(menu.layer.key, 'updateItem')
  assert.equal(menu.layer.item.version, '1.4')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.software.detail(menu.layer.item).pending, null)
  assert.ok(!menu.items.some(item => item.key === 'updInstall'))
  const revealed = []
  assert.ok(desktop.smoke && !desktop.updates.reveal)
  desktop.updates.reveal = folder => revealed.push(folder)
  await until(contents, function available() {
    return document.querySelector('[data-id="updPrevious"]')?.textContent.includes('v1.2')
  })
  await paint(contents, 'previousCopy')
  assert.ok(!JSON.stringify(menu.view()).includes(previous))
  await desktop.dispatch('click-updPrevious', true)
  assert.deepEqual(revealed, [])
  await click('updPrevious')
  assert.deepEqual(revealed, [previous])
  desktop.updates.reveal = null
  const count = api.requests.length
  await desktop.dispatch('home')
  await desktop.dispatch('shop')
  await click('store-0')
  const shelves = menu.shops.shelves
  const index = shelves.findIndex(s => s.key === 'filter/updates')
  assert.deepEqual(shelves[index]?.ids, [game.id])
  const item = menu.software.items.find(item => item.id === game.id)
  assert.ok(menu.software.detail(item).muted && !menu.software.detail(item).visible)
  await desktop.dispatch('shelf-' + index)
  await until(contents, function filtered() {
    return document.querySelector('.shelfNavigation h3')?.textContent === 'Updates' &&
      !document.querySelector('.galleryLights') &&
      document.querySelector('.shelfFacts b')?.textContent === 'Update to 1.3' &&
      document.querySelector('.shopCard')?.getAttribute('aria-label').includes('Update to 1.3') &&
      document.querySelector('.shopCard img')?.naturalWidth > 0 &&
      document.querySelector('.shopCopy p')?.textContent.includes('Installed version 1.1')
  })
  await paint(contents, 'updateShelf')
  await click('item-0')
  assert.equal(menu.shops.selected.id, game.id)
  await click('shopAbout')
  assert.ok(menu.layer.pages.flat().includes('Updates follow your original shop’s reviewed versions.'))
  await desktop.dispatch('back')
  assert.equal(api.requests.length, count)
  await click('pkgUpdate')
  await choose()
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!menu.layer.model.check && !desktop.capture.permitted())
  assert.ok(menu.layer.model.fields.some(row => row.title === 'Access' && row.source === 'Offline → Asks at launch (HTTPS)'))
  await until(contents, function change() {
    return document.querySelector('#panelTitle')?.textContent === 'Update this game?' &&
      document.querySelector('.updateSources')?.textContent.includes('→ Newer versions')
  })
  await paint(contents, 'gameUpdate')
  if (virtual) {
    await desktop.dispatch('back')
    assert.equal(api.downloads.length, 0)
    await require('./package-pad.cjs').trustedUpdate(desktop, { changed, paint })
  } else await choose()
  const next = receipts(storage).get(game.id)
  assert.equal(next.version, '1.3')
  assert.equal(next.network, 'https')
  assert.equal(next.policy, 'version')
  assert.ok(!menu.items.some(item => item.key === 'pkgUpdate'))
  await desktop.dispatch('back')
  assert.equal(menu.layer.key, 'browseShop')
  assert.ok(!menu.shops.shelves.some(s => s.key === 'filter/updates'))
  assert.equal(menu.shops.shelves[menu.layer.shelf].key, 'filter/installed')
  assert.equal(menu.shops.shelves[menu.layer.shelf].ids[menu.layer.selection], game.id)
  const saved = recovery(storage.cartridgeFolder(), book.get(game.id), next)
  assert.equal(library.channels.read(saved), 'pinned')
  assert.equal(api.downloads.length, 4)
  for (const req of api.requests.filter(r => r.kind !== 'shop')) {
    assert.equal(req.previous, (req.kind === 'controller' ? pad : game).commit)
    assert.equal(req.branch, 'main')
  }

  const incompatible = new Map(changes)
  incompatible.set(game.id, { version: '9.0', commit: '9'.repeat(40),
    extra: '<minimumTeleOSVersion>9.0</minimumTeleOSVersion>' })
  const blocked = await advance(desktop, incompatible, true)
  assert.ok(menu.software.items.filter(item => item.pin).every(item => !menu.software.detail(item).pending))
  await listing(0)
  await click('pkgUpdate')
  await choose()
  assert.equal(menu.layer.key, 'listing')
  await until(contents, function upgradeFirst() {
    const row = document.querySelector('[data-id="pkgUpdate"]')
    return row?.disabled && document.querySelector('.shopMessage')?.textContent.startsWith('Installed TeleOS Universal ') &&
      document.querySelector('.requirement')?.textContent.includes(
      'The update requires TeleOS 9.0. Version 1.3 is installed.')
  })
  assert.equal(await read(contents, function installedHost() { return document.querySelector('.shopMessage').textContent }),
    'Installed TeleOS Universal ' + require('../../package.json').version)
  await paint(contents, 'requiredVersion')
  assert.equal(blocked.downloads.length, 0)
  assert.deepEqual(receipts(storage).get(game.id), next)
  await click('play')
  assert.equal(menu.layer.key, 'gameAccess')
  assert.ok(!desktop.live)
  await click(menu.layer.offline)
  await until(desktop.live.game.contents, function stillPlayable() {
    return TeleOS.id === 'example.solar-sketch' && document.body.textContent.includes('Installation test 1.3')
  })
  assert.equal(await read(desktop.live.game.contents, function saved() { return localStorage.getItem('rounds') }), '12')
  await desktop.stop()
  await desktop.dispatch('home')
}

module.exports = { verifyUpdates }
