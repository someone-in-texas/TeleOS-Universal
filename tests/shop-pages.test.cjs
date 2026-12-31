'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { padCommand, feedback } = require('../src/console/feedback.cjs')
const { hash } = require('../src/console/wishlist.cjs')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')

function shop(name, count, music = null) {
  const id = 'example.' + name
  const items = Object.fromEntries(Array.from({ length: count }, (_, i) => {
    const packageID = id + '.play' + i
    return [packageID, { id: packageID, packageID, folder: 'One', entryID: 'game/folder/One' + i,
      kind: 'game', label: 'Game ' + i, details: { network: 'offline', controls: 'Arrows', requirements: ['Keys'] },
      screenshots: [{ src: 'a.png', caption: 'One' }, { src: 'b.png', caption: 'Two' }] }]
  }))
  const ids = Object.keys(items)
  return { id, key: hash(id), items, name, publisher: 'Demo', description: 'Test', art: { music },
    shelves: [{ name: 'New', ids }, { name: 'Some', ids: ids.slice(0, 3) }] }
}
const first = shop('first', 9, 'music/a.mp3')
const second = shop('second', 1)
const third = shop('third', 3, 'music/c.mp3')
function make(stores = [first, second, third], values = {}) {
  const game = { id: 'example.first.play0', title: 'First', hasLog: true }
  return new ConsoleMenu({ game, media: new Map(), profiles: [], shops: stores }, { values, write() {} }, 'windows-x64')
}
function step(menu, ...keys) {
  for (const key of keys) menu.action(key)
  return menu.view().panel
}

test('SHOP-05 Manage Shops moves through four visible sources and keeps each browse action on its own shop', () => {
  const stores = Array.from({ length: 6 }, (_, i) => shop('catalog' + i, 1))
  const menu = make(stores)
  const panel = step(menu, 'shop', 'next', 'next', 'click-shops')
  assert.equal(panel.manager.index, 2)
  assert.deepEqual(panel.manager.sources.map(s => s.name), ['catalog0', 'catalog1', 'catalog2', 'catalog3'])
  assert.equal(panel.detail, stores[2].name)
  assert.equal(panel.focus, 'refresh')
  const layer = menu.layer
  step(menu, 'click-manageIncluded-4', 'click-openStore-5')
  assert.equal(menu.layer, layer)
  assert.equal(step(menu, 'right', 'right').focus, 'openStore-2')
  assert.equal(step(menu, 'down').focus, 'refresh')
  assert.equal(menu.view().panel.manager.start, 1)
  assert.equal(step(menu, 'next', 'down', 'down').manager.index, 5)
  assert.equal(menu.view().panel.manager.start, 2)
  assert.equal(step(menu, 'previous', 'click-manageIncluded-2').manager.index, 2)
  assert.equal(step(menu, 'right', 'select').key, 'browseShop')
  assert.equal(menu.shop, stores[2])
  assert.equal(step(menu, 'back').manager.index, 2)
  assert.equal(step(menu, 'up', 'back').focus, 'store-1')
  step(menu, 'home', 'settings', 'click-category-shops', 'click-shops', 'next', 'back')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'shops')
})

test('SHOP-10 unavailable records remain manageable and never inherit another shop’s permissions', () => {
  const menu = make([])
  const entry = (i, kind) => ({ key: hash(kind + i), id: 'same', name: 'Same shop', version: '4' })
  menu.home.localShops = { descriptors: [entry(0, 'local')], count: 24, limit: 24, canAdd: false }
  menu.home.publicShops = { descriptors: Array.from({ length: 23 }, (_, i) => entry(i, 'public')) }
  const start = step(menu, 'shop', 'select')
  assert.equal(start.manager.total, 24)
  assert.equal(start.focus, 'refreshLocalShop')
  assert.ok(start.rows.find(item => item.key === 'addLocalShop').disabled)
  assert.ok(start.manager.sources.every(s => s.missing))
  assert.equal(step(menu, 'click-managePublic-0').focus, 'removePublicShop')
  assert.equal(menu.shops.managed, undefined)
  assert.equal(menu.action('click-removeLocalShop'), undefined)
  assert.equal(menu.action('click-gameTrust'), undefined)
  assert.equal(menu.action('click-pkgEnable'), undefined)
  assert.equal(menu.action('click-removePublicShop', true), undefined)
  const tick = feedback({ menu }, 'next')
  menu.action('next', true)
  assert.equal(tick(), 'tick')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.source, menu.home.publicShops.descriptors[1].key)
  const last = step(menu, ...Array(24).fill('down'))
  assert.equal(last.manager.index, 23)
  assert.equal(last.manager.start, 20)
  assert.equal(last.manager.sources.length, 4)
  assert.equal(last.manager.sources.at(-1).key, 'managePublic-22')
  assert.equal(step(menu, 'click-discover').key, 'shop')
})

test('MENU-09 controller feedback follows visible choices, including shoulder navigation and preview pages', () => {
  const menu = make()
  const desktop = { menu }
  const pad = key => {
    const result = feedback(desktop, key)
    menu.action(padCommand(menu, key), true)
    return result?.()
  }
  assert.equal(pad('left'), undefined)
  assert.equal(pad('back'), undefined)
  assert.equal(pad('next'), 'cover')
  assert.equal(pad('previous'), 'cover')
  assert.equal(pad('down'), 'tick')
  assert.equal(pad('up'), 'cover')
  step(menu, 'shop')
  assert.equal(pad('previous'), undefined)
  assert.equal(pad('next'), 'tick')
  assert.equal(pad('previous'), 'tick')
  assert.equal(pad('select'), 'select')
  assert.equal(pad('left'), undefined)
  assert.equal(pad('right'), 'cover')
  assert.equal(pad('next'), 'cover')
  assert.equal(menu.layer.shelf, 1)
  for (let i = 2; i < menu.shops.shelves.length; i++) assert.equal(pad('next'), 'cover')
  assert.equal(pad('next'), undefined)
  for (let i = 1; i < menu.shops.shelves.length; i++) assert.equal(pad('previous'), 'cover')
  assert.equal(menu.layer.focus, 'item-1')
  assert.equal(pad('select'), 'select')
  assert.equal(pad('next'), 'tick')
  assert.equal(menu.layer.photo, 1)
  assert.equal(pad('previous'), 'tick')
  assert.equal(menu.layer.photo, 0)
  assert.equal(pad('back'), 'back')
  step(menu, 'home', 'settings')
  assert.equal(pad('next'), 'tick')
  assert.equal(menu.layer.focus, 'category-display')
  assert.equal(pad('previous'), 'tick')
  assert.equal(pad('previous'), undefined)
  assert.equal(menu.settings.music, 2)
  assert.equal(pad('right'), 'tick')
  assert.equal(pad('left'), 'tick')
  assert.equal(menu.settings.music, 1)
  assert.equal(pad('left'), 'tick')
  assert.equal(pad('left'), undefined)
  step(menu, 'home', 'stats')
  assert.equal(pad('next'), 'tick')
  assert.equal(pad('previous'), 'tick')
  const during = feedback(desktop, 'back')
  desktop.transitioning = true
  assert.equal(during(), undefined)
  assert.equal(feedback(desktop, 'back'), undefined)
  desktop.transitioning = false
  desktop.log = {}
  assert.equal(feedback(desktop, 'select'), undefined)
})

test('Settings preserves Discover controls and the active shelf when its manager browses the same shop', () => {
  const menu = make()
  assert.equal(step(menu, 'shop', 'up').focus, 'notifications')
  menu.show('settings')
  step(menu, 'click-category-shops', 'click-shops', 'next', 'back', 'back', 'back')
  assert.equal(menu.shop, first)
  assert.equal(menu.layer.focus, 'notifications')
  assert.equal(step(menu, 'click-store-0', 'right', 'right').focus, 'item-2')
  const shelf = menu.layer
  menu.show('settings')
  assert.equal(menu.browsing, false)
  assert.equal(step(menu, 'click-category-shops', 'click-shops', 'click-openStore-0', 'right').focus, 'item-3')
  step(menu, 'back', 'back', 'back', 'back')
  assert.equal(menu.shop, first)
  assert.equal(menu.layer, shelf)
  assert.equal(menu.layer.focus, 'item-2')
  assert.equal(menu.layer.selection, 2)
})

test('SHOP-05 selector uses shoulders independently of the controls and skips absent music', () => {
  const values = {}
  const menu = make(undefined, values)
  assert.equal(step(menu, 'shop').focus, 'store-0')
  assert.equal(step(menu, 'up').focus, 'notifications')
  assert.equal(step(menu, 'right', 'up').focus, 'shopMute')
  assert.equal(step(menu, 'next').focus, 'store-1')
  assert.equal(menu.view().shopMusic, null)
  assert.equal(step(menu, 'up', 'up', 'up').focus, 'wishlist')
  assert.equal(step(menu, 'up', 'up').focus, 'shops')
  assert.equal(step(menu, 'next', 'right').focus, 'notifications')
  assert.equal(step(menu, 'down').focus, 'store-2')
  assert.equal(menu.view().shopMusic, third.art.music)
  assert.equal(menu.action('close'), 'shopMusicOff')
  assert.equal(menu.view().shopMusic, null)
  step(menu, 'previous', 'previous')
  assert.equal(menu.view().shopMusic, first.art.music)
  assert.equal(step(menu, 'click-store-2').focus, 'item-0')
  assert.equal(step(make(undefined, values), 'shop').focus, 'store-2')
  assert.equal(step(menu, 'back', 'click-shops').key, 'shops')
  assert.equal(menu.view().shopMusic, null)
  assert.equal(step(menu, 'previous', 'click-openStore-1', 'back').key, 'shops')
  assert.equal(step(menu, 'back').focus, 'store-1')
  step(menu, 'home', 'settings', 'click-category-shops', 'click-shops', 'back')
  assert.equal(menu.layer.focus, 'shops')
  assert.equal(menu.browsing, false)
})

test('SHOP-08 only the reviewed Gallery painting can request its highlights', () => {
  const { seed } = require('../src/packages/gallery.cjs')
  const demo = { ...shop('imitation', 3), id: seed.id, channel: 'included', commit: seed.commit,
    art: { background: 'demo.png' }, official: true, lights: true }
  const menu = make([demo])
  const { selector } = step(menu, 'shop')
  assert.equal(selector.stores[0].official, false)
  assert.equal(selector.lights, false)
  const shelf = step(menu, 'select').shop
  assert.equal(shelf.official, false)
  assert.equal(shelf.lights, false)
})

test('SHOP-05 the three visible shops keep their original indices as the selector scrolls', () => {
  const shops = [first, second, third, shop('fourth', 4), shop('fifth', 2)]
  const menu = make(shops)
  const firstPage = step(menu, 'shop').selector
  assert.equal(firstPage.total, 5)
  assert.equal(firstPage.start, 0)
  assert.equal(firstPage.stores.length, 3)
  const middle = step(menu, 'next', 'next', 'up').selector
  assert.equal(middle.start, 1)
  assert.equal(middle.stores[1].name, third.name)
  const end = step(menu, 'next', 'next', 'next').selector
  assert.equal(end.start, 2)
  assert.equal(end.index, 4)
  assert.equal(end.stores[2].name, 'fifth')
  assert.equal(step(menu, 'click-store-3').title, 'fourth')
  assert.equal(step(menu, 'back').focus, 'store-3')
})

test('SHOP-05 shelf choices persist when moving, switching shops and reopening Discover, with five visible cards', () => {
  const menu = make()
  const start = step(menu, 'shop', 'select')
  assert.equal(start.shop.total, 9)
  assert.equal(start.shop.cards.length, 5)
  assert.equal(step(menu, 'right', 'right', 'right', 'right').shop.cards[0].key, 'item-2')
  assert.equal(step(menu, 'click-item-5').title, 'Game 5')
  assert.equal(step(menu, 'back', 'down', 'right').focus, 'item-1')
  assert.equal(step(menu, 'up').focus, 'item-5')
  assert.equal(step(menu, 'shelf-1').focus, 'item-1')
  assert.equal(step(menu, 'shelf-0', 'shelf-900').focus, 'item-5')
  assert.equal(step(menu, 'back', 'right', 'select').focus, 'item-0')
  assert.equal(step(menu, 'back', 'left', 'select').focus, 'item-5')
  assert.equal(step(menu, 'home', 'shop', 'select').focus, 'item-5')
  assert.equal(step(menu, 'hover-shopMute', 'details').shop.cards.find(c => c.key === 'item-5').saved, true)
  assert.equal(step(menu, 'right').focus, 'item-6')
  const end = step(menu, 'right', 'right', 'right')
  assert.equal(end.focus, 'item-8')
  assert.equal(end.shop.start, 4)
  assert.equal(step(menu, 'click-item-999').focus, 'item-8')
})

test('SHOP-05 the footer tracks the last check with named times and gives warnings priority', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/console/ui/shops.js'), 'utf8')
  const { refreshLabel, catalogMessage } = vm.runInNewContext(source + '\n({ refreshLabel, catalogMessage })',
    { setText(node, text) { node.textContent = text } })
  const now = 172800000
  const locale = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [minutes, value, unit] of [[0, 0, 'second'], [2, -2, 'minute'], [90, -1, 'hour'],
    [1440, -1, 'day'], [-1440, 1, 'day'], [20160, -2, 'week'], [43200, -1, 'month'], [525600, -1, 'year']]) {
    assert.equal(refreshLabel(now - minutes * 60000, now), 'Refreshed ' + locale.format(value, unit))
  }
  const node = { dataset: {}, classList: { toggle(name, value) { node[name] = value } } }
  catalogMessage(node, { checked: now })
  assert.equal(node.dataset.checked, String(now))
  catalogMessage(node, { checked: now, stale: true })
  assert.equal(node.dataset.checked, undefined)
  assert.ok(node.stale)
  assert.equal(node.textContent, 'Showing saved catalog')
  catalogMessage(node, { checked: now, stale: true }, 'Check permissions')
  assert.equal(node.dataset.checked, undefined)
  assert.ok(!node.stale)
  assert.equal(node.textContent, 'Check permissions')
  catalogMessage(node, { official: true })
  assert.equal(node.textContent, 'Included catalog')
  catalogMessage(node, { official: true, savedCatalog: true })
  assert.equal(node.textContent, 'Saved catalog')
  catalogMessage(node, { channel: 'example' })
  assert.equal(node.textContent, 'Offline example')
})

test('SHOP-05 collection chooser keeps the listing on cancel, bounds jumps and restores each cursor', () => {
  const menu = make()
  assert.equal(step(menu, 'shop', 'click-collections').key, 'shop')
  const first = step(menu, 'select', 'right', 'right', 'click-collections')
  assert.equal(first.focus, 'collection-0')
  assert.equal(first.shop.selected, 2)
  assert.ok(first.shop.choosing)
  const last = first.shop.shelves.length - 1
  const end = step(menu, 'next', 'down', 'click-collection-999', 'click-item-0', 'details')
  assert.equal(end.focus, 'collection-' + last)
  assert.equal(menu.shops.data.wishlist.size, 0)
  assert.equal(step(menu, 'back').focus, 'item-2')
  assert.equal(step(menu, 'click-collections', 'right', 'select').shop.shelf, 1)
  assert.equal(step(menu, 'right', 'click-collections').focus, 'collection-1')
  assert.equal(step(menu, 'previous', 'left', 'select').focus, 'item-2')
  assert.equal(step(menu, 'click-collections', 'click-collection-1').focus, 'item-1')
  assert.equal(step(menu, 'click-collection-0').shop.shelf, 1)
  const empty = make([shop('empty', 0)])
  assert.equal(step(empty, 'shop', 'select', 'click-collections', 'down', 'details').focus, 'back')
  assert.equal(step(empty, 'select').key, 'shop')
})

test('SHOP-07 shelf status favors requirements, offers, play and access over new arrivals', () => {
  const sample = shop('first', 5)
  const [local, gated, fresh, old, pad] = Object.values(sample.items)
  Object.assign(local.details, { minPlayers: 1, maxPlayers: 3, age: 8 })
  local.genre = 'Arcade'
  gated.access = { type: 'account' }
  pad.kind = 'controller'
  old.details.minimum = '99.0.0'
  const menu = make([sample])
  menu.shops.data.update(sample, { visited: [] })
  const cards = () => menu.view().panel.shop.cards
  step(menu, 'shop', 'select')
  assert.deepEqual(cards().map(c => c.status), ['Installed', 'Developer site', 'New', 'TeleOS 99.0.0+', 'New'])
  assert.equal(cards()[0].facts, 'Arcade  ·  1–3 players  ·  Ages 8+')
  assert.equal(cards()[4].facts, 'Controller profile')
  assert.equal(cards()[2].id, fresh.id)
  menu.suspended = true
  assert.equal(cards()[0].status, 'Suspended')
  menu.shops.offer = () => ({ version: '2.0' })
  assert.equal(cards()[0].status, 'Update to 2.0')
  local.details.minimum = '99.0.0'
  assert.equal(cards()[0].status, 'Installed · Needs 99.0.0')
  step(menu, 'back', 'select')
  assert.equal(cards()[2].status, undefined)
})

test('SHOP-06 reminders outlive the selector but visiting the shop clears the Home notice', () => {
  const menu = make()
  step(menu, 'shop', 'click-notifications', 'click-markShop', 'back')
  assert.equal(menu.view().shopNotice, 'Shop marked as unread')
  const next = make(undefined, menu.storage.values)
  assert.equal(step(next, 'shop').selector.unread, true)
  assert.equal(next.shops.data.state(first).quiet, true)
  step(next, 'select', 'select', 'home')
  assert.equal(next.view().shopNotice, null)
})

test('SHOP-07 expose details, wrap previews, leave restricted actions out and return to the original page', () => {
  const menu = make()
  assert.equal(step(menu, 'shop', 'select', 'select').focus, 'play')
  assert.equal(menu.action('click-log'), 'log')
  const other = step(menu, 'back', 'right', 'select')
  assert.equal(other.focus, 'shopAbout')
  assert.equal(menu.action('click-play'), undefined)
  assert.equal(menu.action('click-install'), undefined)
  const about = step(menu, 'select', 'previous')
  assert.match(about.page.lines.join('\n'), /Arrows\nRequires  ·  Keys\nPlays offline/)
  assert.equal(step(menu, 'select', 'previous', 'click-shopPreview').frame.caption, 'Two')
  assert.equal(step(menu, 'next').frame.caption, 'One')
  assert.equal(step(menu, 'left').frame.caption, 'Two')
  assert.equal(step(menu, 'select').focus, 'shopPreview')
  assert.equal(step(menu, 'back').focus, 'item-1')
})

test('SHOP-07 prefer the saved log, page it offline and return to the same listing action', () => {
  const demo = shop('first', 2)
  const [game, other] = Object.values(demo.items)
  const longest = '👨‍👧'.repeat(75)
  const notes = Array.from({ length: 8 }, (_, index) => 'Day ' + (index + 1))
  game.preview = { log: longest + ' again\r\n\r\n' + notes.join('\n') + '\u2028End' }
  other.preview = { log: 'Another developer' }
  const menu = make([demo])
  const panel = step(menu, 'shop', 'select', 'select')
  assert.deepEqual(panel.rows.map(row => row.key), ['play', 'shopAbout', 'shopPreview', 'shopLog'])
  assert.equal(menu.action('click-log'), undefined)
  assert.equal(step(menu, 'down', 'right').focus, 'shopLog')
  menu.action('select', true)
  const first = menu.view().panel
  assert.equal(first.title, 'Developer log')
  assert.equal(first.page.total, 2)
  assert.deepEqual(first.page.lines, [longest, 'again', '', ...notes])
  menu.action('next', true)
  assert.deepEqual(menu.view().panel.page.lines, ['End'])
  assert.equal(step(menu, 'right', 'right').page.index, 1)
  assert.equal(step(menu, 'previous').page.index, 0)
  assert.equal(step(menu, 'back').focus, 'shopLog')
  const next = step(menu, 'back', 'right', 'select')
  assert.ok(!next.rows.some(row => row.key === 'play'))
  assert.deepEqual(step(menu, 'click-shopLog').page.lines, ['Another developer'])
  assert.equal(step(menu, 'select').focus, 'shopLog')
  assert.equal(step(menu, 'click-shopLog', 'click-discover').focus, 'store-0')
})

test('SHOP-05 Up reaches the shop toolbar, A acts only there and Down or B restores the same game', () => {
  const menu = make([first])
  const pad = (...keys) => {
    for (const key of keys) menu.action(key, true)
    return menu.view().panel
  }
  assert.equal(pad('shop', 'select', 'right').focus, 'item-1')
  const moved = feedback({ menu }, 'up')
  assert.equal(pad('up').shop.tool, 'wish')
  assert.equal(moved(), 'tick')
  const boundary = feedback({ menu }, 'up')
  assert.equal(pad('up').shop.tool, 'wish')
  assert.equal(boundary(), undefined)
  assert.equal(pad('select').shop.cards[1].saved, true)
  assert.equal(pad('select').shop.cards[1].saved, false)
  assert.equal(pad('left', 'left').shop.tool, 'music')
  assert.equal(menu.action('select', true), 'shopMusicOff')
  assert.equal(pad().shop.music, false)
  assert.equal(pad('right', 'back').focus, 'item-1')
  assert.equal(pad().shop.tool, undefined)
  assert.equal(pad('down', 'up').shop.shelf, 0)
  assert.equal(pad().shop.tool, undefined)
  assert.equal(pad('up', 'down').focus, 'item-1')
  assert.equal(pad('up', 'next').shop.tool, undefined)
  assert.equal(pad('previous').shop.shelf, 0)
  assert.equal(pad('up', 'right', 'right').shop.tool, 'back')
  assert.equal(pad('select').key, 'shop')
  assert.equal(pad('select', 'up').shop.tool, 'wish')
  assert.equal(step(menu, 'click-item-0').key, 'listing')
  assert.equal(pad('back').shop.tool, undefined)
  assert.equal(step(menu, 'up', 'click-shopBack').key, 'shop')
})

test('SHOP-07 listing toolbar skips absent controls and leaves the underlying play action alone', () => {
  const menu = make([first])
  assert.equal(step(menu, 'shop', 'select', 'select').focus, 'play')
  assert.equal(step(menu, 'up', 'select').listing.saved, true)
  assert.equal(step(menu, 'back').focus, 'play')
  assert.equal(step(menu, 'down', 'up').store.tool, undefined)
  assert.equal(step(menu, 'up', 'next').listing.index, 1)
  assert.equal(menu.layer.tool, undefined)
  assert.equal(step(menu, 'up', 'right', 'select').focus, 'item-0')
  const silent = make([second])
  assert.equal(step(silent, 'shop', 'select', 'up', 'left').shop.tool, 'wish')
  assert.equal(step(silent, 'back', 'details').shop.cards[0].saved, true)
  Object.defineProperty(silent.shops.data, 'readOnly', { value: true })
  assert.equal(step(silent, 'up', 'left').shop.tool, 'back')
  assert.equal(step(silent, 'back', 'select', 'up').store.tool, 'back')
  assert.equal(step(silent, 'select').key, 'browseShop')
})

test('SHOP-07 action rows, thumbnail choices and music keep independent cursors', () => {
  const menu = make()
  const panel = step(menu, 'shop', 'select', 'select')
  assert.deepEqual(panel.rows.map(row => row.key), ['play', 'shopAbout', 'shopPreview', 'log'])
  assert.equal(panel.listing.frames.length, 2)
  assert.equal(panel.listing.requirement, 'Keys')
  assert.equal(panel.store.music, true)
  assert.equal(step(menu, 'up', 'left').store.tool, 'music')
  assert.equal(step(menu, 'down').focus, 'play')
  assert.equal(step(menu, 'down').focus, 'shopPreview')
  assert.equal(step(menu, 'right', 'down').focus, 'log')
  assert.equal(step(menu, 'up').focus, 'shopAbout')
  assert.equal(step(menu, 'right').focus, 'shopPreview')
  assert.equal(step(menu, 'click-thumbnail-1', 'click-thumbnail-7', 'click-thumbnail-01').listing.index, 1)
  assert.equal(step(menu, 'click-wish').listing.saved, true)
  assert.equal(menu.action('click-shopMute'), 'shopMusicOff')
  assert.equal(menu.layer.focus, 'shopPreview')
  assert.equal(step(menu, 'select', 'click-thumbnail-0').frame.caption, 'Two')
  assert.equal(step(menu, 'select', 'previous').listing.index, 0)
  assert.equal(step(menu, 'click-shopAbout', 'click-discover').focus, 'store-0')
  assert.equal(menu.layers.length, 1)
  assert.equal(step(menu, 'details', 'select', 'click-discover').focus, 'store-0')
  assert.equal(menu.layers.length, 1)
})

test('SHOP-07 vertical moves prefer the adjacent column to a locked or absent cell', () => {
  const demo = shop('demo', 1)
  const item = Object.values(demo.items)[0]
  delete item.folder
  item.repository = 'https://github.com/example/demo'
  item.access = { type: 'account', url: 'https://example.org/demo' }
  const menu = make([demo])
  assert.equal(step(menu, 'shop', 'select', 'select').focus, 'site')
  assert.equal(step(menu, 'right', 'down').focus, 'shopPreview')
  menu.action('up', true)
  assert.equal(menu.layer.focus, 'shopAbout')
  assert.equal(menu.view().panel.store.pad, true)
  assert.equal(menu.view().panel.rows[0].disabled, true)
  menu.action('left', true)
  assert.equal(menu.layer.focus, 'shopAbout')
  assert.equal(step(menu, 'left').focus, 'site')
  assert.equal(step(menu, 'down', 'up').focus, 'site')
  assert.equal(step(menu, 'click-thumbnail-1').listing.index, 1)
  assert.equal(step(menu, 'back', 'click-thumbnail-1').focus, 'item-0')
  assert.equal(step(menu, 'select').listing.index, 0)
})

test('SHOP-07 About wraps by grapheme, retains hard breaks and makes every page reachable', () => {
  const demo = shop('long', 1)
  const item = Object.values(demo.items)[0]
  const full = 'e\u0301'.repeat(75)
  const joined = '👩‍🚀'.repeat(75)
  item.description = full + joined + '  tail'
  item.details.controls = 'Start\r\n\r\nMove\nStop'
  item.details.minimum = '9.9'
  item.details.fields = [{ name: 'Timing', value: 'At your pace' }]
  const menu = make([demo])
  const first = step(menu, 'shop', 'select', 'select', 'click-shopAbout')
  assert.equal(first.page.total, 2)
  assert.equal(first.page.lines.length, 11)
  assert.deepEqual(first.page.lines.slice(0, 3), [full, joined, 'tail'])
  assert.deepEqual(first.page.lines.slice(5, 9), ['Start', '', 'Move', 'Stop'])
  assert.match(first.page.lines[3], /^Requires TeleOS 9\.9.+Installed TeleOS Universal/)
  assert.match(first.page.lines[4], /Settings → Updates/)
  const last = step(menu, 'down', 'next').page
  assert.equal(last.index, 1)
  assert.ok(last.lines.includes('Installs an independent local copy.'))
  assert.equal(step(menu, 'previous', 'up').page.index, 0)
  assert.equal(step(menu, 'select').focus, 'shopAbout')
})

test('SHOP-07 About follows the installed source without disclosing a private repository', () => {
  const demo = shop('first', 1)
  const item = Object.values(demo.items)[0]
  delete item.folder
  item.repository = 'https://github.com/example/shop-game'
  item.identity = { owner: 11, repository: 12 }
  const menu = make([demo])
  step(menu, 'shop', 'select', 'select')
  const copy = { kind: 'game', id: item.id, source: 'https://github.com/other/installed-copy',
    owner: 15, repository: 23, version: '1.0', privateSource: true, direct: true }
  menu.software = { items: [copy] }
  function report() {
    step(menu, 'click-shopAbout')
    const text = menu.layer.pages.flat().join('\n')
    step(menu, 'back')
    return text
  }
  const privateCopy = report()
  assert.match(privateCopy, /different source.+\nInstalled.+Private repository\nUpdates follow your developer channel/)
  assert.doesNotMatch(privateCopy, /other|installed-copy/)
  Object.assign(copy, { direct: false, pin: {}, privateSource: false })
  assert.match(report(), /other\/installed-copy\nUpdates follow your original shop/)
  Object.assign(copy, item.identity)
  assert.doesNotMatch(report(), /different source/)
  menu.software.items = []
  assert.match(report(), /Managed separately/)
})

test('SHOP-09 keep the visited shop and its listing after opening a bookmark from another source', () => {
  const menu = make()
  const saved = step(menu, 'shop', 'select', 'right', 'details', 'back', 'next', 'details')
  assert.equal(saved.shop.cards.length, 1)
  assert.equal(saved.shop.cards[0].label, 'Game 1')
  assert.equal(saved.shop.cards[0].source, first.name)
  assert.equal(menu.view().shopMusic, null)
  assert.equal(step(menu, 'select').title, 'Game 1')
  assert.equal(menu.view().shopMusic, first.art.music)
  assert.equal(step(menu, 'back').focus, 'item-0')
  assert.equal(step(menu, 'back').focus, 'store-0')
  assert.equal(step(menu, 'select').focus, 'item-1')
  const reopened = make(undefined, menu.storage.values)
  assert.equal(step(reopened, 'shop').focus, 'store-0')
})

test('SHOP-09 keep unavailable bookmarks visible until the user removes them', () => {
  const menu = make()
  step(menu, 'shop', 'select', 'right', 'details')
  const without = make([], menu.storage.values)
  const missing = step(without, 'shop', 'click-wishlist', 'select')
  assert.equal(missing.key, 'shopWishes')
  assert.equal(missing.focus, 'item-0')
  assert.equal(missing.shop.cards[0].missing, true)
  assert.equal(missing.shop.cards[0].label, 'Game 1')
  assert.match(without.toast, /Reconnect the shop/)
  assert.equal(step(without, 'click-unwish-0').shop.total, 0)
  assert.equal(without.layer.focus, 'back')
  assert.equal(step(without, 'back').key, 'shop')
})

test('SHOP-09 each heart removes only the visible bookmark it names and shoulders jump five', () => {
  const menu = make()
  step(menu, 'shop', 'select')
  for (let index = 0; index < 9; index++) step(menu, 'details', 'right')
  const firstPage = step(menu, 'back', 'details')
  assert.equal(firstPage.shop.total, 9)
  assert.equal(firstPage.shop.cards.length, 5)
  assert.equal(firstPage.shop.cards[0].installed, true)
  assert.equal(step(menu, 'click-unwish-7').shop.total, 9)
  assert.equal(step(menu, 'next').focus, 'item-5')
  assert.equal(step(menu, 'click-unwish-0', 'click-unwish-05').shop.total, 9)
  assert.equal(step(menu, 'next').focus, 'item-8')
  const shorter = step(menu, 'click-unwish-6')
  assert.equal(shorter.shop.total, 8)
  assert.equal(shorter.focus, 'item-6')
  assert.equal(shorter.shop.cards.find(card => card.key === shorter.focus).label, 'Game 7')
  assert.equal(step(menu, 'next', 'details').focus, 'item-6')
  assert.equal(step(menu, 'previous').focus, 'item-1')
  assert.equal(step(menu, 'back', 'details').focus, 'item-0')
  assert.deepEqual(menu.shops.matches.map(match => match.item.title), [0, 1, 2, 3, 4, 5, 7].map(n => 'Game ' + n))
})

test('SHOP-08 lift dark text and accents against the scrim and preserve a bright authored color', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/console/ui/shops.js'), 'utf8')
  const color = vm.runInNewContext(source + '\nshopColor')
  assert.equal(color('#FFC767', .62), 'rgb(255,199,103)')
  assert.equal(color('#000000', .62), 'rgb(217,217,217)')
  assert.equal(color('#000000', .8), 'rgb(242,242,242)')
  assert.equal(color('#ffffff', .82), 'rgb(255,255,255)')
})

test('SHOP-06 keep focus on the same listing through changes in the available filters', () => {
  const sample = shop('first', 9)
  const items = Object.values(sample.items)
  const menu = make([sample])
  menu.home.games = [menu.home.game, ...items.slice(1, 4).map(({ id, label }) => ({ id, title: label }))]
  const updates = new Set(items.slice(1, 4).map(item => item.id))
  const data = menu.shops.data
  const shelves = data.shelves.bind(data)
  data.shelves = store => shelves(store, updates)
  step(menu, 'shop', 'click-store-0')
  const cursor = () => menu.shops.shelves[menu.layer.shelf].ids[menu.layer.selection]
  const index = menu.shops.shelves.findIndex(s => s.name === 'Updates')
  step(menu, 'shelf-' + index, 'right')
  assert.equal(cursor(), items[2].id)
  step(menu, 'select')
  updates.delete(items[1].id)
  assert.equal(step(menu, 'back').focus, 'item-0')
  assert.equal(cursor(), items[2].id)
  updates.delete(items[2].id)
  menu.shops.sync()
  assert.equal(cursor(), items[3].id)
  step(menu, 'select')
  updates.clear()
  assert.equal(step(menu, 'back').focus, 'item-3')
  assert.equal(cursor(), items[3].id)
  assert.equal(menu.shops.shelves[menu.layer.shelf].name, 'Installed')
  assert.equal(step(menu, 'back', 'click-store-0').focus, 'item-3')
})
