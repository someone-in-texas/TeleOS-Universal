'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { ProfileManager, pickerOptions } = require('../src/console/profile-manager.cjs')
const { controlsAvailable, refreshLabel } = require('../src/console/commands.cjs')
const { scratch } = require('../tools/scratch.cjs')

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'profile-menu-'))
  const storage = openStorage(base)
  t.after(() => { storage.close(); fs.rmSync(base, { recursive: true, force: true }) })
  const menu = new ConsoleMenu({ profiles: [], game: { id: 'example.game' }, media: new Map() }, storage, 'linux-arm64')
  const host = { menu, storage, ready: true, active: true, toast() {},
    window: { isFullScreen: () => false, isDestroyed: () => false, isMinimized: () => false } }
  const result = { canceled: false, filePaths: [path.resolve(__dirname, '../vendor/contract/fixtures/Keys/Controller.xml')] }
  const manager = new ProfileManager(host, async () => result)
  menu.action('settings')
  menu.action('click-category-controllers')
  menu.action('click-types')
  return { host, menu, manager, result, root: storage.controllerFolder() }
}

test('PAD-02 an import belongs to the Controllers settings page, even while the chooser is open', async t => {
  const { menu, manager, result } = setup(t)
  let resolve
  manager.choose = () => new Promise(done => { resolve = done })
  menu.action('home')
  menu.action('controllers')
  await manager.action('importProfile')
  assert.equal(resolve, undefined)
  menu.action('home')
  menu.action('settings')
  menu.action('click-category-controllers')
  const pending = manager.action('importProfile')
  menu.action('click-category-sound')
  resolve(result)
  await pending
  assert.equal(menu.settingsPane, 'sound')
  assert.deepEqual(menu.home.profiles, [])
})

test('PAD-02 manual imports cannot reuse a game ID before or after preview', async t => {
  const { manager, menu, root } = setup(t)
  await manager.action('importProfile')
  assert.equal(menu.layer.key, 'importReview')
  menu.home.game.id = menu.layer.profile.id
  await manager.action('installProfile')
  assert.equal(menu.layer.key, 'problem')
  menu.back()
  await manager.action('importProfile')
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})

test('PAD-02 show the USB launch choice only on the corresponding unchanged profile', async t => {
  const { manager, menu, result } = setup(t)
  result.filePaths[0] = path.resolve(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml')
  await manager.action('importProfile')
  assert.match(menu.view().panel.text, /Direct input stays off/)
  await manager.action('installProfile')
  menu.action('select')
  const profile = menu.home.profiles[0]
  assert.equal(menu.view().panel.text, [
    'Standard layout', 'Example Test Pad  ·  USB  ·  F00D:1234',
    'Read-only HID  ·  Report 1  ·  4 bytes', 'Capture button mapped'
  ].join('\n'))
  assert.match(menu.view().panel.controls, /USB input is off/)
  menu.usbProfile = { id: profile.id, digest: profile.manifest }
  assert.match(menu.view().panel.controls, /Selected for USB/)
  menu.usbProfile.digest = 'a'.repeat(64)
  assert.match(menu.view().panel.controls, /mapping changed/)
  menu.usbProfile.id = 'example.keys'
  assert.match(menu.view().panel.controls, /USB input is off/)
})

test('PAD-02 native picker options allow a single XML without enabling directory-only dialogs on Windows or Linux', () => {
  assert.deepEqual(pickerOptions('win32').properties, ['openFile', 'dontAddToRecent'])
  assert.deepEqual(pickerOptions('linux').properties, ['openFile'])
  assert.deepEqual(pickerOptions('darwin').properties, ['openFile', 'openDirectory', 'noResolveAliases'])
})

test('PAD-02 recheck the picker result and a subsequent approval after every unsafe desktop transition', async t => {
  for (const change of [
    h => { h.menu.full = true }, h => { h.menu.pad = true }, h => { h.active = false },
    h => { h.window.isFullScreen = () => true }, h => { h.log = {} }, h => { h.ending = true },
    h => { h.transitioning = true }, h => { h.menu.phase = 'playing' }, h => { h.window.isDestroyed = () => true }
  ]) {
    const first = setup(t)
    first.manager.choose = async () => { change(first.host); return first.result }
    await first.manager.action('importProfile')
    assert.equal(first.menu.layer.key, 'types')
    const { manager, menu, host, root } = setup(t)
    await manager.action('importProfile')
    assert.equal(menu.layer.key, 'importReview')
    assert.equal(menu.layer.focus, 'back')
    assert.ok(!controlsAvailable(host))
    change(host)
    await manager.action('installProfile')
    manager.sync()
    assert.equal(menu.layer.key, 'types')
    assert.deepEqual(fs.readdirSync(root), ['owner'])
  }
})

test('PAD-02 catch intervening navigation and reject concurrent pickers, stale events and pad desktop actions', async t => {
  const { manager, menu, host, result, root } = setup(t)
  assert.equal(refreshLabel(host), 'Refresh Controller Types')
  let finish, calls = 0
  manager.choose = () => new Promise(resolve => { finish = resolve; calls++ })
  const first = manager.action('importProfile')
  await manager.action('importProfile')
  menu.back()
  menu.show('types')
  finish(result)
  await first
  assert.equal(calls, 1)
  assert.equal(menu.layer.key, 'types')
  menu.full = true
  assert.equal(menu.action('click-importProfile'), undefined)
  menu.full = false
  assert.equal(menu.action('click-openProfiles', true), undefined)
  assert.equal(menu.action('click-importProfile', true), undefined)
  let revealed
  manager.reveal = async dir => { revealed = dir }
  await manager.action('openProfiles')
  assert.equal(revealed, undefined)
  assert.equal(menu.action('click-openProfiles'), 'openProfiles')
  await manager.action('openProfiles')
  assert.equal(revealed, root)
  manager.choose = async () => result
  menu.action('click-importProfile')
  assert.equal(menu.layer.key, 'profileSource')
  await manager.action(menu.action('click-chooseProfile'))
  assert.equal(menu.layer.key, 'importReview')
  menu.action('back')
  manager.sync()
  await manager.action('installProfile')
  assert.deepEqual(fs.readdirSync(root), ['owner'])
})
