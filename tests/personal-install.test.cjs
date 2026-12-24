'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { ShopManager } = require('../src/console/shop-manager.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { snapshot } = require('../src/runtime/shop-project.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { tree } = require('../src/packages/tree.cjs')

const game = 'example.bench', pad = 'example.test-pad'

async function setup(t, id = game, connected = false) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'shop-install-'))
  const storage = openStorage(base)
  const folder = path.join(base, 'Author')
  fs.cpSync(path.resolve(__dirname, '../vendor/contract/fixtures'), folder, { recursive: true })
  const source = path.join(folder, id === pad ? 'Pad' : 'Bench')
  const notice = path.join(source, 'NOTICE')
  fs.writeFileSync(notice, 'Source notice')
  if (connected) {
    const catalog = path.join(folder, 'TeleOS-Shop.xml')
    fs.writeFileSync(catalog, fs.readFileSync(catalog, 'utf8').replaceAll(game, id))
    const manifest = path.join(source, 'cartridge.xml')
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8')
      .replace(game, id).replace('network="offline"', 'network="https"'))
  }
  const home = { shops: [], media: new Map(), game: { id: 'other.game', title: 'Other' }, profiles: [] }
  const subscriptions = new LocalShops(home, storage, async request => snapshot(request))
  await subscriptions.open()
  await subscriptions.approve(await subscriptions.prepare('add', folder), () => true)
  const menu = new ConsoleMenu(home, storage, 'linux-arm64')
  const host = { navigation: 0, menu, storage, ready: true, active: true, gallery: {},
    management: { library: subscriptions }, capture: { pending: new Set() },
    window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false },
    present() { host.profiles.sync(); host.shopManager.sync() }, toast(text) { menu.toast = text } }
  host.profiles = new ProfileManager(host)
  host.library = new GameLibrary(path.join(base, 'app'), 'linux-arm64', storage, home)
  const manager = host.shopManager = new ShopManager(host)
  t.after(async () => {
    await manager.close()
    subscriptions.close()
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  menu.action('shop')
  menu.action('select')
  if (id === pad) menu.action('shelf-2')
  menu.action('click-item-0')
  assert.equal(menu.shops.selected.id, id)
  async function click(key) {
    host.navigation++
    const effect = menu.action('click-' + key)
    if (effect) await manager.action(effect)
    host.present()
  }
  const root = id === pad ? storage.controllerFolder() : storage.cartridgeFolder()
  const review = async () => {
    await click('reviewShop')
    assert.equal(menu.layer.key, 'shopReview')
    assert.equal(menu.layer.focus, 'back')
    assert.ok(menu.layer.review.files > 1)
    assert.ok(!JSON.stringify(menu.view()).includes(base))
    return menu.layer.review.key
  }
  return { manager, menu, storage, host, subscriptions, folder, source, notice, root, click, review }
}

test('SHOP-15 an independent game copy survives shop removal and the same button cannot install twice', async t => {
  const { menu, host, subscriptions, storage, source, root, click, review } = await setup(t)
  const before = tree(source)
  const first = await review()
  await click('back')
  const key = await review()
  assert.notEqual(first, key)
  await click(first)
  assert.equal(menu.layer.key, 'shopReview')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  await click(key)
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.layer.focus, 'play')
  assert.equal(menu.home.game.id, 'other.game')
  assert.deepEqual(menu.home.gameIssues, [])
  assert.equal(storage.values.gameCopies.entries.length, 1)
  assert.equal(tree(source).digest, before.digest)
  assert.equal(tree(path.join(root, game)).digest, before.digest)
  await click(key)
  assert.equal(storage.values.gameCopies.entries.length, 1)
  menu.shelf()
  await subscriptions.approve(await subscriptions.prepare('remove', menu.shop.key), () => true)
  fs.rmSync(source, { recursive: true })
  host.library.refresh()
  assert.equal(host.library.open(game).metadata.id, game)
})

test('SHOP-15 copy a network game only after disclosure and never transfer a network grant', async t => {
  const id = 'demo.letter'
  const { menu, host, storage, source, root, click, review } = await setup(t, id, true)
  const before = tree(source)
  const key = await review()
  assert.equal(menu.layer.review.network, 'https')
  assert.match(menu.view().panel.text, /ask for Internet access/)
  await click(key)
  assert.equal(menu.layer.focus, 'play')
  assert.equal(host.library.open(id).network, 'https')
  assert.equal(tree(path.join(root, id)).digest, before.digest)
  assert.ok(!Object.hasOwn(storage.values.gameCopies.entries[0], 'network'))
  fs.appendFileSync(path.join(root, id, 'cartridge.xml'), ' ')
  assert.throws(() => host.library.open(id))
})

test('SHOP-15 recheck the entire controller source then import XML alone', async t => {
  const { menu, host, notice, root, click, review } = await setup(t, pad)
  const first = await review()
  fs.appendFileSync(notice, ' changed')
  await click(first)
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  menu.back()
  menu.controllerMode = 'virtual'
  await click(await review())
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.layer.focus, 'shopAbout')
  assert.match(menu.toast, /Restart/)
  assert.ok(menu.profilesChanged && menu.home.profiles.some(item => item.id === pad))
  assert.deepEqual(fs.readdirSync(path.join(root, 'Test Pad')), ['Controller.xml'])
  assert.ok(fs.existsSync(notice))
  assert.equal(host.library.copies.records().size, 0)
})

test('SHOP-15 entry, focus, generation and display changes discard stale installation approvals', async t => {
  const { host, menu, manager, click, review, root } = await setup(t)
  const inspect = click('reviewShop')
  menu.action('back')
  host.present()
  await inspect
  assert.equal(menu.layer.key, 'browseShop')
  menu.action('click-item-0')
  for (const change of [
    () => { host.active = false }, () => { menu.pad = true }, () => { host.live = {} },
    () => { menu.full = true }, () => { host.sheetOpen = true }, () => { host.transitioning = true }
  ]) {
    const key = await review()
    change()
    host.present()
    assert.equal(menu.layer.key, 'listing')
    Object.assign(host, { active: true, live: null, transitioning: false, sheetOpen: false })
    Object.assign(menu, { pad: false, full: false })
    await click(key)
    assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
  const install = click(await review())
  host.navigation++
  host.present()
  await install
  assert.equal(menu.layer.key, 'listing')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  const last = click(await review())
  await manager.close()
  await last
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  assert.equal(host.library.copies.records().size, 0)
})

test('SHOP-15 recheck a staged game after the final live source read and preserve unrelated edits', async t => {
  for (const cause of ['source', 'copy', 'display', 'registration', 'controller']) {
    const { host, menu, storage, subscriptions, root, notice, click, review } = await setup(t)
    const key = await review()
    const original = subscriptions.check.bind(subscriptions)
    const target = path.join(root, game)
    const edited = path.join(target, 'NOTICE')
    let staged = false
    subscriptions.check = async (...args) => {
      const selected = await original(...args)
      if (fs.existsSync(target)) {
        staged = true
        if (cause === 'source') fs.appendFileSync(notice, ' change')
        if (cause === 'copy') fs.writeFileSync(edited, 'Player file')
        if (cause === 'display') {
          host.transitioning = true
          host.present()
          host.transitioning = false
        }
        if (cause === 'registration') {
          await subscriptions.approve(await subscriptions.prepare('remove', menu.shop.key), () => true)
        }
        if (cause === 'controller') {
          const dir = path.join(storage.controllerFolder(), 'Other')
          fs.mkdirSync(dir)
          fs.writeFileSync(path.join(dir, 'Controller.xml'), '<controller id="' + game + '"/>')
        }
      }
      return selected
    }
    await click(key)
    assert.ok(staged)
    if (cause === 'registration') {
      assert.equal(menu.layer.key, 'shop')
      assert.equal(menu.view().panel.detail, 'No shops yet')
    }
    assert.ok(!fs.existsSync(path.join(target, 'cartridge.xml')))
    assert.equal(host.library.copies.records().size, 0)
    if (cause === 'copy') assert.equal(fs.readFileSync(edited, 'utf8'), 'Player file')
    else assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
})

test('SHOP-15 preserve folders created between review and confirmation and report a safe error', async t => {
  const { menu, root, click, review, source } = await setup(t)
  const key = await review()
  const conflict = path.join(root, game)
  fs.mkdirSync(conflict)
  fs.writeFileSync(path.join(conflict, 'test'), 'untouched')
  await click(key)
  assert.equal(menu.layer.key, 'problem')
  assert.ok(!JSON.stringify(menu.view()).includes(source))
  assert.deepEqual(fs.readdirSync(conflict), ['test'])
})

test('SHOP-15 a failed registration cannot publish a game and a late file conflict releases its reservation', async t => {
  const { menu, storage, host, root, click, review } = await setup(t)
  const file = path.join(root, game, 'cartridge.xml')
  const copies = host.library.copies
  const save = copies.storage
  copies.storage = { ...save, write() { throw new Error('Full volume') } }
  await click(await review())
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
  assert.equal(storage.values.gameCopies, undefined)
  menu.back()
  let reserved = false
  copies.storage = { ...save, write() {
    save.write()
    if (storage.values.gameCopies) {
      assert.equal(fs.existsSync(file), false)
      fs.writeFileSync(file, 'Other work', { flag: 'wx' })
      reserved = true
    }
  } }
  await click(await review())
  assert.equal(reserved, true)
  assert.equal(menu.layer.key, 'problem')
  assert.equal(storage.values.gameCopies, undefined)
  assert.equal(fs.readFileSync(file, 'utf8'), 'Other work')
  storage.checkCurrent()
})

test('SHOP-15 finish the approved local package even if the shop goes offline after reservation', async t => {
  const { reviewPublication, finishPublication } = require('../src/runtime/resume-install.cjs')
  const { host, menu, root, click, review, folder, storage } = await setup(t)
  const file = path.join(root, game, 'cartridge.xml')
  const key = await review()
  const { linkSync } = fs
  try {
    fs.linkSync = (from, to) => {
      linkSync(from, to)
      if (to === file) throw new Error('Stopped')
    }
    await click(key)
  } finally { fs.linkSync = linkSync }
  assert.equal(menu.layer.key, 'problem')
  assert.throws(() => host.library.open(game))
  fs.renameSync(folder, folder + '-offline')
  const view = reviewPublication(host.library, host.profiles.catalog)
  assert.equal(view.id, game)
  assert.ok(finishPublication(view, host.library, host.profiles.catalog, () => true))
  assert.equal(storage.values.pendingExchange, undefined)
  host.library.refresh()
  assert.equal(host.library.open(game).metadata.id, game)
})
