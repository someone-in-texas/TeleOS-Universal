'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { ShopManagement, options } = require('../src/console/shop-management.cjs')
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
  assert.equal(menu.layer.key, 'localShop')
  assert.equal(menu.view().shopMusic, null)
  assert.equal(JSON.stringify(menu.view()).includes(folder), false)
  assert.equal(menu.layer.focus, 'openStore-0')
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
  assert.equal(menu.layer.key, 'localShop')
})
