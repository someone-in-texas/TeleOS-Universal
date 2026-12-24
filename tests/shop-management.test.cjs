'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { ShopManagement, options } = require('../src/console/shop-management.cjs')
const { developerSite, sitePrompt } = require('../src/console/developer-site.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { snapshot } = require('../src/runtime/shop-project.cjs')
const { Discovery } = require('../src/console/discovery.cjs')
const { scratch } = require('../tools/scratch.cjs')

async function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'manage-'))
  const storage = openStorage(base)
  const folder = path.join(base, 'Author project')
  fs.cpSync(path.join(__dirname, '../vendor/contract/fixtures'), folder, { recursive: true })
  const file = path.join(folder, 'TeleOS-Shop.xml')
  const home = { media: new Map(), profiles: [], game: { id: 'fixture.test' }, shops: [] }
  const library = new LocalShops(home, storage, async request => snapshot(request))
  await library.open()
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const host = { navigation: 0, menu, storage, ready: true, active: true, toast(message) { menu.toast = message },
    present() { management.sync() },
    window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false } }
  host.profiles = new ProfileManager(host)
  const dialogs = []
  const management = new ShopManagement(host, library, async () => ({ filePaths: [file] }),
    async options => { dialogs.push(options); return { response: 1 } })
  t.after(() => { management.close(); storage.close(); fs.rmSync(base, { recursive: true, force: true }) })
  const click = async key => {
    host.navigation++
    const effect = menu.action('click-' + key)
    if (effect) await management.action(effect)
    host.present()
  }
  menu.action('shop')
  await click('shops')
  return { file, folder, home, menu, host, management, click, dialogs, storage }
}

const address = 'https://Shop.Example.org/tickets'

async function gated(t, type = 'account', url = address) {
  const context = await setup(t)
  const { management, click, file, menu, dialogs } = context
  const listing = '<cartridge id="sample.remote"><repository>https://github.com/example/remote</repository>' +
    '<label>Ticket Office</label><access type="' + type + '" url="' + url + '"/></cartridge>'
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(
    '<cartridge id="example.bench"><folder>Bench</folder></cartridge>', listing))
  await click('addLocalShop')
  await click('store-0')
  await click('item-0')
  assert.equal(menu.layer.key, 'listing')
  dialogs.length = 0
  const calls = []
  management.external = { copy: url => calls.push(['copy', url]), open: async url => calls.push(['open', url]) }
  return { ...context, calls }
}

test('SHOP-14 restrict system handoff to canonical HTTPS pages and keep special addresses copy-only', () => {
  const page = url => developerSite({ repository: 'https://github.com/example/source', access: { type: 'account', url } })
  assert.equal(page('https://Example.org').browser, 'https://example.org/')
  for (const value of ['https://localhost', 'https://app.local', 'https://app.localhost/', 'file:///tmp',
    'mailto:invalid', 'http://example.org', 'https://0x7f.0xff', 'https://127.0.0.1/',
    'https://example.org/../x', 'https://u:@example.org', 'https://example.org/?id=2', 'https://example.org/#a',
    'https://example.org:443/', 'https://example.org/%40', 'https://example.org/' + 'a'.repeat(512)]) {
    assert.equal(page(value), undefined)
  }
  for (const value of ['https://example.org//x', 'https://example.org/a+b', 'https://xn--bcher-kva.example/']) {
    assert.equal(page(value).browser, null)
    assert.deepEqual(sitePrompt(page(value)).buttons, ['Cancel', 'Copy Address'])
  }
})

test('SHOP-14 each kind has a separate Cancel-first desktop review and no grant from a site visit', async t => {
  for (const [type, title] of [['purchase', 'Purchase on developer site'], ['account', 'Visit developer site'],
    ['age-check', 'Check age on developer site']]) {
    const { menu, management, click, calls, dialogs, storage } = await gated(t, type)
    assert.equal(menu.items[0].label, title + '…')
    assert.equal(menu.action('click-site', true), undefined)
    assert.ok(menu.items.every(row => row.key !== 'site'))
    menu.pad = false
    menu.full = true
    await click('site')
    assert.deepEqual(dialogs, [])
    menu.full = false
    const before = JSON.stringify(storage.values)
    for (const response of [undefined, 0, 3, '2', 1, 2]) {
      management.confirm = async options => { dialogs.push(options); return { response } }
      await click('site')
    }
    assert.equal(dialogs.length, 6)
    const sheet = dialogs[0]
    assert.equal(sheet.message, title + '?')
    assert.equal(sheet.defaultId, 0)
    assert.equal(sheet.cancelId, 0)
    assert.deepEqual(sheet.buttons, ['Cancel', 'Copy Address', 'Open in Browser'])
    assert.ok(sheet.detail.includes(address))
    assert.deepEqual(calls, [['copy', address], ['open', address.toLowerCase()]])
    management.external.open = async () => { throw new Error('private browser message') }
    await click('site')
    assert.equal(menu.toast, 'Developer site unavailable. Check the address in About.')
    assert.equal(JSON.stringify(storage.values), before)
    assert.equal(menu.layer.key, 'listing')
    assert.ok(!menu.items.some(row => row.key === 'reviewShop'))
  }
})

test('SHOP-14 expire approval on controller, activation, selection, catalog and window changes', async t => {
  const { host, menu, file, management, calls, click } = await gated(t)
  for (const invalidate of [
    () => { host.navigation++ }, () => { host.active = false }, () => { host.transitioning = true },
    () => { menu.full = true }, () => { menu.pad = true }, () => { menu.point('shopAbout') },
    () => { host.sheetOpen = true }, () => { host.profiles.busy = true }
  ]) {
    management.confirm = async () => { invalidate(); return { response: 2 } }
    await click('site')
    Object.assign(host, { active: true, transitioning: false, sheetOpen: false })
    host.profiles.busy = menu.full = menu.pad = false
  }
  management.confirm = async () => {
    await management.action('site')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(address, 'https://other.example.org/'))
    return { response: 2 }
  }
  await click('site')
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(calls, [])
})

test('SHOP-14 never forward a missing button, a renderer-supplied URL or a failing browser response', async t => {
  const { menu, management, calls, click } = await gated(t, 'purchase', 'https://shop.example.org/a+b')
  management.confirm = async () => ({ response: 2 })
  await click('site')
  await click('site-https://other.example.org/')
  assert.equal(menu.layer.key, 'listing')
  assert.deepEqual(calls, [])
  management.confirm = async () => ({ response: 1 })
  management.external.copy = () => { throw new Error('private detail') }
  await click('site')
  assert.equal(menu.toast, 'Developer site unavailable. Check the address in About.')
})

test('SHOP-10 require an explicit, single windowed selection and a fresh confirmation', async t => {
  assert.deepEqual(options('darwin').properties, ['openFile', 'openDirectory', 'noResolveAliases'])
  assert.deepEqual(options('linux').properties, ['openFile'])
  assert.deepEqual(options('win32').properties, ['openFile', 'dontAddToRecent'])
  const { menu, host, home, file, management, click, dialogs } = await setup(t)
  const { choose } = management
  for (const selection of [undefined, { filePaths: [] }, { filePaths: [file, file] }, { canceled: true, filePaths: [file] }]) {
    management.choose = async () => selection
    await click('addLocalShop')
  }
  for (const change of [
    () => { host.active = false }, () => { host.navigation++ }, () => { host.transitioning = true },
    () => { menu.pad = true }, () => { menu.full = true }, () => { host.sheetOpen = true },
    () => { menu.point('back') }, () => { menu.show('shops') }, () => { host.profiles.busy = true }
  ]) {
    management.choose = async () => { change(); return choose() }
    await click('addLocalShop')
    Object.assign(host, { active: true, transitioning: false, sheetOpen: false })
    Object.assign(menu, { pad: false, full: false })
    host.profiles.busy = false
  }
  assert.deepEqual(dialogs, [])
  assert.deepEqual(home.shops, [])
  management.choose = choose
  for (const response of [0, 2, true, '1', undefined]) {
    management.confirm = async () => ({ response })
    await click('addLocalShop')
    assert.equal(menu.layer.key, 'shops')
    assert.equal(home.shops.length, 0)
  }
  management.confirm = async () => {
    host.active = false
    management.sync()
    host.active = true
    return { response: 1 }
  }
  await click('addLocalShop')
  assert.deepEqual(home.shops, [])
})

test('SHOP-10 reviewing a local project from its shelf still requires a windowed desktop and acceptance', async t => {
  const { menu, file, folder, click, dialogs } = await setup(t)
  await click('addLocalShop')
  await click('store-0')
  const original = menu.shop
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('1.0.0', '2.0.0'))
  menu.action('close', true)
  assert.equal(menu.layer.key, 'localShop')
  assert.equal(menu.layer.focus, 'back')
  assert.ok(!JSON.stringify(menu.view()).includes(folder))
  menu.action('back')
  await click('checkShop')
  assert.equal(menu.layer.focus, 'refreshLocalShop')
  assert.deepEqual(menu.items.map(r => r.key), ['refreshLocalShop', 'back'])
  await click('removeLocalShop')
  assert.equal(dialogs.length, 1)
  assert.equal(menu.shop, original)
  await click('refreshLocalShop')
  assert.equal(dialogs.at(-1).defaultId, 0)
  assert.equal(dialogs.at(-1).buttons[1], 'Use Reviewed Files')
  assert.equal(menu.layer.key, 'browseShop')
  assert.equal(menu.layer.focus, 'item-0')
  assert.equal(menu.shop.version, '2.0.0')
  assert.ok(!menu.shops.positions.has(original))
  assert.equal(menu.shops.trust.trusted(menu.shop), false)
})

test('SHOP-10 maintain shelf selection and bookmarks while replacing only the personal catalog', async t => {
  const { menu, home, file, folder, storage, click, dialogs } = await setup(t)
  await click('addLocalShop')
  assert.equal(menu.layer.key, 'shop')
  assert.equal(menu.layer.focus, 'store-0')
  assert.equal(home.shops.length, 1)
  assert.equal(dialogs.length, 1)
  assert.equal(dialogs[0].defaultId, 0)
  assert.equal(dialogs[0].cancelId, 0)
  assert.ok(dialogs[0].detail.includes(folder))
  assert.equal(JSON.stringify(menu.view()).includes(folder), false)
  assert.equal(menu.shops.trust.trusted(menu.shop), false)
  await click('store-0')
  menu.action('details')
  assert.equal(menu.shops.data.wishlist.size, 1)
  menu.action('back')
  await click('markShop')
  await click('shops')
  await click('manageLocal-0')
  assert.equal(menu.layer.key, 'shops')
  assert.equal(menu.layer.kind, 'local')
  assert.equal(menu.view().shopMusic, null)
  assert.equal(JSON.stringify(menu.view()).includes(folder), false)
  assert.equal(menu.layer.focus, 'addLocalShop')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('1.0.0', '2.0.0'))
  await click('refreshLocalShop')
  assert.equal(menu.layer.key, 'shop')
  assert.equal(menu.shop.version, '2.0.0')
  assert.equal(menu.shops.data.unread(menu.shop), true)
  assert.ok(menu.shops.matches[0].listing)
  await click('shops')
  await click('manageLocal-0')
  await click('removeLocalShop')
  assert.equal(dialogs.at(-1).buttons[1], 'Remove Shop')
  assert.equal(menu.layer.key, 'shop')
  assert.equal(home.shops.length, 0)
  const data = new Discovery(home, storage)
  assert.equal(data.readOnly, false)
  assert.equal(data.prefs.size, 0)
  assert.equal(data.wishlist.size, 1)
  assert.equal(menu.shops.matches[0].listing, undefined)
  assert.ok(fs.existsSync(file))
  await click('shops')
  await click('addLocalShop')
  assert.equal(menu.shops.data.unread(menu.shop), false)
  assert.ok(menu.shops.matches[0].listing)
})

test('SHOP-10 remove and refresh are unavailable to pads and in full screen, including pending approvals', async t => {
  const { menu, home, management, click, dialogs } = await setup(t)
  await click('addLocalShop')
  await click('shops')
  await click('manageLocal-0')
  menu.action('down', true)
  assert.ok(!menu.items.some(row => row.key === 'removeLocalShop'))
  menu.displayMode(true, false)
  await click('removeLocalShop')
  await click('refreshLocalShop')
  assert.equal(dialogs.length, 1)
  menu.displayMode(false, false)
  management.confirm = async () => {
    menu.displayMode(false, true)
    management.sync()
    menu.displayMode(false, false)
    return { response: 1 }
  }
  await click('removeLocalShop')
  assert.equal(home.shops.length, 1)
  assert.equal(menu.layer.key, 'shops')
  assert.equal(menu.layer.kind, 'local')
})
