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
  [game.id, { version: '1.3', commit: '7'.repeat(40), extra: '<updatePolicy>version</updatePolicy>' }],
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
    return { revision, file(name) { assert.equal(name, 'TeleOS-Shop.xml'); return xml },
      recheck() { signal.throwIfAborted() } }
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

async function verifyUpdates(desktop, { changed, listing, choose, paint, virtual }) {
  const { menu, contents, storage, library } = desktop
  const click = key => desktop.dispatch('click-' + key)
  const book = receipts(storage)
  const api = await advance(desktop, changes, false)
  await listing(5)
  assert.ok(!menu.packages.status(menu.shops.selected).saved)
  assert.ok(!menu.items.some(item => item.key === 'pkgApprove'))
  await click('pkgUpdate')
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
  await listing(0)
  await click('pkgUpdate')
  await choose()
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!menu.layer.model.check && !desktop.capture.permitted())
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
  assert.equal(next.policy, 'version')
  assert.ok(!menu.items.some(item => item.key === 'pkgUpdate'))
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
  await listing(0)
  await click('pkgUpdate')
  await choose()
  assert.equal(menu.layer.key, 'listing')
  await until(contents, function upgradeFirst() {
    const row = document.querySelector('[data-id="pkgUpdate"]')
    return row?.disabled && document.querySelector('.description')?.textContent.includes(
      'The update requires TeleOS 9.0. Version 1.3 is installed.')
  })
  await paint(contents, 'requiredVersion')
  assert.equal(blocked.downloads.length, 0)
  assert.deepEqual(receipts(storage).get(game.id), next)
  await click('play')
  await until(desktop.live.game.contents, function stillPlayable() {
    return TeleOS.id === 'example.solar-sketch' && document.body.textContent.includes('Installation test 1.3')
  })
  assert.equal(await read(desktop.live.game.contents, function saved() { return localStorage.getItem('rounds') }), '12')
  await desktop.stop()
  await desktop.dispatch('home')
}

module.exports = { verifyUpdates }
