'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { bootSettings } = require('../src/host/boot.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { CatalogChecks } = require('../src/console/catalog-checks.cjs')
const { PublicManager } = require('../src/console/public-manager.cjs')
const { ProfileManager } = require('../src/console/profile-manager.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { LocalShops } = require('../src/runtime/local-shops.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { galleryStore, gallerySeed } = require('../src/runtime/shops.cjs')
const { receipts } = require('../src/updates/receipts.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { publicFiles } = require('./public-gallery.cjs')
const { games, transport, listings } = require('../src/checks/listing.cjs')
const { testChannels } = require('./activate.cjs')
const { channels } = require('../src/host/channels.cjs')

// The Linux image builder repeats this suite with its actual native helper.
const direct = require.main === module && !process.execArgv.includes('--test')
const [flag, build, extra] = direct ? process.argv.slice(2) : []
if (flag !== undefined) {
  assert.equal(flag, '--channels')
  assert.match(build, /^[a-f0-9]{64}$/)
  assert.equal(extra, undefined)
}

test('Only an interactive Boot player can open the fixed unprivileged system panel', async () => {
  let mode = 0o755, uid = 0
  const env = { DISPLAY: ':1', TELEOS_BOOT_SESSION: '1', LD_PRELOAD: 'ignored', TOKEN: 'ignored' }
  const stat = name => ({ mode, uid, isFile: () => name.endsWith('/system-settings'), isDirectory: () => true })
  const calls = []
  const options = { env, stat, launch(...args) {
    calls.push(args)
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('close', 0))
    return child
  } }
  for (const target of ['linux-arm64', 'macos-x64', 'macos-arm64', 'windows-x64', 'windows-arm64']) {
    assert.equal(bootSettings(target, '/opt/teleos', false, options), undefined)
  }
  const panel = (overrides = {}) => bootSettings('linux-x64', '/opt/teleos', false, { ...options, ...overrides })
  assert.equal(bootSettings('linux-x64', '/opt/teleos', true, options), undefined)
  assert.equal(bootSettings('linux-x64', '/elsewhere', false, options), undefined)
  const staged = '/home/player/.teleos-console-abc_1234/TeleOS-Universal-linux-x64'
  assert.ok(bootSettings('linux-x64', staged, false, options))
  assert.equal(bootSettings('linux-x64', staged + '/..', false, options), undefined)
  assert.equal(bootSettings('linux-x64', staged.replace('player', 'other'), false, options), undefined)
  assert.equal(panel({ env: {} }), undefined)
  assert.equal(panel({ stat: () => { throw new Error('Missing') } }), undefined)
  const launch = panel()
  assert.equal(await launch('untrusted'), true)
  assert.deepEqual(calls, [['/usr/lib/teleos/system-settings', [], {
    cwd: '/', stdio: 'ignore', env: { DISPLAY: ':1', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
  }]])
  mode = 0o777
  assert.equal(panel(), undefined)
  mode = 0o755
  uid = 1000
  assert.equal(await launch(), false)
  assert.equal(calls.length, 1)
})

test('Home offers Boot settings only on System and honors an explicit windowed preference', () => {
  const storage = { values: {}, write() {} }
  const open = boot => new ConsoleMenu({ media: new Map(), game: { id: 'example.test' } }, storage, 'linux-x64', boot)
  const desktop = open(false)
  assert.equal(desktop.settings.fullAtLaunch, false)
  desktop.openSetting('system', 'bootSettings')
  assert.deepEqual(desktop.rows.map(row => row.key), ['about'])
  const menu = open(true)
  assert.equal(menu.settings.fullAtLaunch, true)
  menu.displayMode(true, false)
  menu.action('settings', true)
  assert.equal(menu.action('click-bootSettings'), undefined)
  for (let i = 0; i < 8; i++) menu.action('down', true)
  menu.action('right', true)
  assert.equal(menu.layer.focus, 'bootSettings')
  assert.equal(menu.action('select', true), 'bootSettings')
  assert.equal(menu.action('click-bootSettings'), 'bootSettings')
  menu.action('click-category-display')
  menu.action('click-fullAtLaunch')
  assert.equal(menu.settings.fullAtLaunch, false)
  assert.equal(menu.full, true)
  assert.equal(open(true).settings.fullAtLaunch, false)
})

const game = games[0]
function catalog(release) {
  const next = release ? listings.replace(game.commit, release.commit) : listings
  return publicFiles({ commit: (release ? 'e' : 'a').repeat(40), xml: Buffer.from(
    '<shop format="1"><id>' + seed.id + '</id><name>Test Shelf</name><publisher>TeleOS</publisher>' +
    '<version>' + (release ? '1.4.0' : '1.3.0') + '</version><description>Example</description>' +
    '<collection name="One">' + next + '</collection></shop>') })
}

async function player(t, boot = true, trusted = true) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'boot-shop-'))
  const storage = openStorage(base)
  const home = { profiles: [], media: new Map(), shops: [], game: { id: 'test.original' } }
  const subscriptions = new LocalShops(home, storage)
  t.after(async () => {
    await menu.packages.close()
    library.channels.close?.()
    checks.close()
    subscriptions.close()
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  await subscriptions.open()
  const store = galleryStore(subscriptions, storage)
  const source = { ...catalog(), active: () => true, signal: new AbortController().signal }
  const reviewed = await store.prepare(seed.source, source)
  await store.approve(reviewed, source)
  const menu = new ConsoleMenu(home, storage, 'linux-x64', boot)
  if (trusted) menu.shops.trust.save(store.shop, true)
  const api = transport(store.shop)
  menu.software = { busy: false, shopOffer() {} }
  let now = 0
  const hub = new ControllerHub({
    action(command, index, token) {
      const result = menu.action(command, true)
      if (result?.type === 'catalog') checks.action(result.key, { index, token })
      if (result?.type === 'package') menu.packages.action(result.key, { index, token })
      host.present()
    }
  }, () => now)
  const library = new GameLibrary(path.join(base, 'app'), 'linux-x64', storage, home)
  library.channels = build ? channels(path.resolve(__dirname, '..'), build, base, { desktop: true }) : testChannels()
  const host = { menu, library, storage, photos: {}, controllers: { hub }, active: true,
    updates: { allowed: () => host.active }, toast: text => { menu.toast = text },
    present() {
      checks.sync()
      menu.packages.sync()
      const panel = menu.layer?.key === 'packagePad' ? menu.layers.at(-2).key : menu.layer?.key
      hub.context({ active: host.active, playing: false, count: 4, panel, usingPad: menu.pad, haptics: false })
    }
  }
  host.profiles = new ProfileManager(host)
  const checks = menu.catalogChecks = new CatalogChecks(host, store, api.reader)
  menu.packages = new PublicManager(host, checks)
  menu.displayMode(true, false)
  menu.action('shop', true)
  host.present()
  const send = key => hub.event({ kind: 'state', token: 1, frame: { ...neutral,
    buttons: neutral.buttons.map((_, i) => Number(i === key)) } })
  const tap = key => { send(key); send(); hub.tick(); menu.packages.tick() }
  hub.event({ kind: 'add', token: 1, key: 1, switchLayout: false })
  send()
  tap(0)
  tap(0)
  assert.equal(menu.layer.key, 'listing')
  function arm(title) {
    tap(0)
    assert.equal(menu.view().panel.title, title, menu.toast)
    assert.equal(menu.layer.focus, 'back')
    menu.packages.presented(menu.layer.token)
    now += 225
    hub.tick()
    menu.packages.tick()
    assert.equal(menu.layer.phase, 'armed')
  }
  const accept = () => { tap(15); tap(0) }
  return { hub, host, api, menu, checks, tap, arm, accept, storage, store }
}

test('Trusted Boot shop from a blank preview to an installed game and a reviewed update by controller', async t => {
  const { menu, host, api, checks, tap, arm, accept, storage, store } = await player(t)
  assert.equal(menu.layer.focus, 'catalogPreview')
  arm('Check this preview?')
  tap(2)
  assert.match(menu.view().panel.text, /github.com\/example\/solar-sketch/)
  tap(2)
  tap(1)
  assert.equal(api.requests.length, 0)
  arm('Check this preview?')
  accept()
  await checks.finished
  assert.equal(menu.layer.focus, 'pkgInstall', menu.layer.previewMessage)
  assert.equal(api.downloads.length, 0)
  assert.equal(receipts(storage).has(game.id), false)
  arm('Install this game?')
  accept()
  await menu.packages.finished
  const before = receipts(storage).get(game.id)
  assert.equal(before?.version, '1.1', menu.toast)
  const folder = path.join(storage.cartridgeFolder(), before.folder)
  assert.equal(host.library.channels.read(folder), 'pinned')
  assert.ok(menu.games.some(row => row.id === game.id))
  tap(1)
  const release = { version: '1.3', commit: '7'.repeat(40) }
  const changed = new Map([[game.id, release]])
  const newer = catalog(release)
  const preview = transport(store.shop, changed)
  checks.reader = (spec, signal) => spec.kind === 'shop' ? newer.reader(spec, signal) : preview.reader(spec, signal)
  tap(3)
  assert.equal(menu.layer.focus, 'catalogOnce')
  arm('Check this shop now?')
  accept()
  await checks.finished
  assert.equal(gallerySeed(store.shop).version, '1.4.0', checks.message)
  assert.equal(checks.status, 'Off')
  assert.equal(preview.downloads.length, 0)
  checks.reader = transport(store.shop, changed).reader
  tap(1)
  tap(0)
  tap(15)
  assert.equal(menu.layer.focus, 'catalogPreview')
  arm('Check this preview?')
  accept()
  await checks.finished
  assert.equal(menu.layer.focus, 'pkgUpdate', menu.layer.previewMessage)
  arm('Update this game?')
  accept()
  await menu.packages.finished
  assert.equal(receipts(storage).get(game.id)?.version, '1.3', menu.toast)
  assert.equal(host.library.channels.read(folder), 'pinned')
  const root = storage.cartridgeFolder()
  const recovery = fs.readdirSync(root).find(name => name.startsWith('.teleos-recovery-'))
  assert.ok(fs.readFileSync(path.join(root, recovery, before.folder, 'cartridge.xml'), 'utf8').includes('1.1'))
  assert.equal(menu.full, true)
})

test('Controller checks require Boot, continuing trust, foreground focus and the original connection', async t => {
  for (const [boot, trusted] of [[false, true], [true, false]]) {
    const { menu } = await player(t, boot, trusted)
    assert.ok(!menu.items.some(row => row.key === 'catalogPreview'))
  }
  for (const change of ['lost', 'blur', 'trust', 'switch']) {
    const { menu, checks, hub, host, api, arm, tap, store } = await player(t)
    checks.action('catalogPreview')
    assert.equal(menu.layer.key, 'listing')
    arm('Check this preview?')
    tap(15)
    if (change === 'lost') hub.event({ kind: 'drop', token: 1 })
    if (change === 'blur') host.active = false
    if (change === 'trust') menu.shops.trust.save(store.shop, false)
    if (change === 'switch') menu.pad = false
    host.present()
    assert.equal(hub.consent, null)
    assert.equal(api.requests.length, 0)
    assert.equal(checks.status, 'Off')
  }
})

test('Losing the issuing controller while a preview is in flight stops the reader and grants nothing', async t => {
  const { menu, checks, hub, host, arm, accept, storage } = await player(t)
  const opened = Promise.withResolvers()
  checks.reader = (_, signal) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    opened.resolve(signal)
  })
  arm('Check this preview?')
  accept()
  const signal = await opened.promise
  assert.equal(checks.busy, true)
  hub.event({ kind: 'drop', token: 1 })
  host.present()
  await checks.finished
  assert.equal(signal.aborted, true)
  assert.equal(menu.shops.card.preview, undefined)
  assert.equal(receipts(storage).has(game.id), false)
})
