'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { routeKeys, shortcut } = require('../src/console/keys.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { scratch } = require('../tools/scratch.cjs')

// TeleOS Platform, Save Data navigation. Keep the shared trace runnable offline.
const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/settings-saves-v1.json'))
const trace = JSON.parse(bytes)
const game = { id: 'test.settings', title: 'Example', version: '1', entryHash: 'fixture', hasLog: true }
const home = () => ({ game, media: new Map(), shops: [], profiles: [] })
const build = (target = 'linux-x64', storage = { values: { edition: 'universal' }, write() {} }) =>
  new ConsoleMenu(home(), storage, target)
function go(menu, ...commands) {
  for (const key of commands) menu.action(key)
}

test('P01 shared category and navigation contract on each host configuration', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a8d83b469bbca0eacc6e25ff1c2cce1e037dbe06c9986182f1fe5ae777d45d40')
  assert.equal(trace.format, 1)
  for (const os of ['windows', 'linux', 'macos']) for (const cpu of ['x64', 'arm64']) for (const pad of [false, true]) {
    const menu = build(os + '-' + cpu)
    for (const step of trace.steps) {
      menu.action(step.input === 'open' ? 'settings' : step.input, pad)
      if (step.pane === 'home') {
        assert.equal(menu.layer, undefined)
        continue
      }
      const { categories, category, rows, focus } = menu.view().panel
      assert.deepEqual(categories.map(s => s.id), trace.categories)
      assert.equal(category, step.category)
      assert.equal(focus, step.pane === 'rail' ? 'category-' + category : rows[step.row].key)
      if (step.music !== undefined) assert.equal(menu.settings.music, step.music)
    }
    assert.deepEqual(Object.keys(menu.storage.values).sort(), ['edition', 'records', 'settings'])
  }
})

test('P01 preview is read only, each original command appears once and hidden routes cannot activate', () => {
  const expected = {
    sound: ['music', 'chimes'], display: ['tvScale', 'fullAtLaunch', 'full'],
    controllers: ['controllers', 'haptics', 'lights', 'types', 'importProfile', 'bluetooth'],
    saveData: ['all','import','export','backup','history','storage','gallery','removed'].map(key => 'saves-' + key),
    keyboard: ['keys'], accessibility: ['reduced'], shops: ['shops'], updates: ['updates'],
    system: ['about'], help: ['help', 'consoleLog', 'about', 'website']
  }
  for (const target of ['windows-x64', 'linux-arm64', 'macos-arm64']) {
    const menu = build(target, { values: { edition: 'universal' }, write: assert.fail })
    go(menu, 'click-settings')
    for (const category of trace.categories) {
      go(menu, 'hover-category-' + category, 'click-category-unknown', 'click-saveData')
      assert.equal(menu.settingsPane, 'rail')
      assert.equal(menu.layer.focus, 'category-' + category)
      assert.deepEqual(menu.rows.map(row => row.key), expected[category])
      if (category === 'system') {
        const platform = menu.view().panel.info[0][1]
        assert.ok(platform.startsWith({ windows: 'Windows', linux: 'Linux', macos: 'macOS' }[target.split('-')[0]]))
      }
      if (category === 'help') assert.equal(menu.rows[0].label.includes('AirPlay'), menu.mac)
    }
    go(menu, 'click-chimes', 'click-louder', 'click-keys', 'back')
    assert.equal(menu.focus, 'settings')
    assert.equal(menu.layer, undefined)
    assert.equal(menu.full, false)
    go(menu, 'settings', 'click-category-system', 'click-about')
    const about = menu.view().panel
    assert.ok(about.text.startsWith('© ' + new Date().getFullYear()))
    assert.ok(!about.text.includes('someone-in-texas'))
    assert.equal(about.text.includes('TeleOS for Mac'), menu.mac)
    assert.equal(about.rows.some(row => row.key === 'getMac'), menu.mac)
  }
})

test('About and Help only open the fixed website from a desktop input in a window', () => {
  for (const about of [false,true]) {
    const menu = build()
    go(menu,'settings',about ? 'click-category-system' : 'click-category-help')
    if (about) go(menu,'click-about')
    else assert.equal(menu.view().panel.note, 'TeleOS Universal  ·  © ' + new Date().getFullYear())
    const link = () => menu.rows.find(r=>r.key==='website')
    assert.equal(link().label,'www.teleos.games')
    assert.equal(menu.action('click-website'),'website')
    assert.equal(menu.action('select'),'website')
    assert.notEqual(menu.action('select',true),'website')
    assert.equal(link().disabled,true)
    for (const key of ['changing','full']) {
      menu[key]=true
      assert.notEqual(menu.action('click-website'),'website')
      assert.equal(link().disabled,true)
      menu[key]=false
    }
    menu.dismissPanels()
    assert.notEqual(menu.action('click-website'),'website')
  }
})

test('P02 Back restores nested pages, their parent row, a shortcut caller and a suspended selection', () => {
  for (const [category, child] of [['controllers', 'controllers'], ['controllers', 'types'],
    ['keyboard', 'keys'], ['shops', 'shops'],
    ['updates', 'updates'], ['system', 'about'], ['help', 'help'], ['help', 'consoleLog']]) {
    const menu = build()
    menu.suspended = true
    menu.show('details')
    const caller = menu.layer
    menu.action('down')
    const before = caller.focus
    menu.show('settings')
    go(menu, 'click-category-' + category, 'click-' + child)
    assert.equal(menu.layer.key, child)
    if (child === 'controllers') {
      assert.deepEqual(menu.rows.map(row => row.key), ['order', 'player-0', 'player-1', 'player-2', 'player-3', 'back'])
    } else if (child === 'keys') {
      go(menu, 'click-bind-settings', 'back')
      assert.equal(menu.recording, undefined)
      assert.equal(menu.layer.focus, 'bind-settings')
    } else if (child === 'about') {
      go(menu, 'click-consoleLog', 'back')
      assert.equal(menu.layer.focus, 'consoleLog')
    }
    go(menu, 'back')
    assert.equal(menu.settingsPane, category)
    assert.equal(menu.layer.focus, child)
    go(menu, 'back', 'back')
    assert.equal(menu.layer, caller)
    assert.equal(menu.layer.focus, before)
    assert.equal(menu.suspendedID, game.id)
    menu.show('settings')
    go(menu, 'home')
    assert.equal(menu.layer, undefined)
    assert.equal(menu.suspendedID, game.id)
  }
  const menu = build()
  go(menu, 'click-controllers', 'back')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'controllers')
  go(menu, 'click-settings', 'click-category-shops', 'click-shops', 'back', 'back', 'back')
  assert.equal(menu.focus, 'settings')
})

test('P02 badge and Help override session memory and leave Back on their actual rows', () => {
  const menu = build()
  menu.software = { badge: '2 updates', items: [], issues: [], canCheck() { return false } }
  go(menu, 'settings', 'down', 'back', 'click-updateBadge')
  assert.equal(menu.layer.key, 'updates')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'updates')
  assert.equal(menu.settingsPane, 'updates')
  menu.openSetting('help', 'help')
  assert.equal(menu.layer.key, 'help')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'help')
  go(menu, 'back', 'back')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'game')
})

test('P02 held Right does not carry into the volume control and fresh keys repeat within a pane', () => {
  const menu = build()
  const contents = new EventEmitter()
  routeKeys(contents, false, () => 'home', action => menu.action(action), { menu })
  function send(type, isAutoRepeat = false) {
    let blocked = false
    contents.emit('before-input-event', { preventDefault() { blocked = true } }, { code: 'ArrowRight', type, isAutoRepeat })
    assert.ok(blocked)
  }
  go(menu, 'settings')
  send('keyDown', true)
  assert.equal(menu.settingsPane, 'rail')
  send('keyDown')
  send('keyDown', true)
  assert.equal(menu.layer.focus, 'music')
  go(menu, 'back')
  send('keyDown', true)
  assert.equal(menu.settingsPane, 'rail')
  send('keyUp')
  go(menu, 'right')
  assert.equal(menu.layer.focus, 'music')
  assert.equal(menu.settings.music, 2)
  send('keyDown')
  send('keyDown', true)
  send('keyUp')
  assert.equal(menu.settings.music, 4)
  assert.equal(shortcut({ code: 'Tab', shift: true }, 'home', false, menu), 'up')
})

test('P02 a removed controller profile leaves focus near its old position, skipping disabled actions', () => {
  const menu = build()
  menu.home.profiles = Array.from({ length: 3 }, (_, i) => ({ id: 'test.' + i, name: 'Pad ' + i, version: '1' }))
  go(menu, 'settings', 'click-category-controllers', 'click-types', 'hover-profile-2')
  assert.equal(menu.view().panel.focus, 'profile-2')
  menu.home.profiles.pop()
  menu.displayMode(true, false)
  assert.equal(menu.rows[2].key, 'importProfile')
  assert.equal(menu.rows[2].disabled, true)
  assert.equal(menu.layer.focus, 'profile-1')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'types')
  assert.equal(menu.settingsPane, 'controllers')
})

test('P02 player lights work from the pad and controller setup stays window-only', () => {
  const menu = build()
  go(menu, 'settings', 'click-category-controllers')
  assert.equal(menu.rows.at(-1).disabled, true)
  menu.wireless = { settings: true, busy: false }
  assert.deepEqual(menu.action('click-bluetooth'), { type: 'wireless', key: 'bluetooth' })
  for (const key of ['importProfile', 'bluetooth']) {
    menu.action('hover-' + key)
    assert.equal(menu.layer.focus, key)
    assert.equal(menu.action('select', true), 'refocus')
    assert.equal(menu.layer.focus, 'types')
    assert.equal(menu.settingsPane, 'controllers')
  }
  menu.action('up', true)
  assert.equal(menu.layer.focus, 'lights')
  assert.equal(menu.action('select', true), 'settings')
  assert.equal(menu.settings.lights, false)
  menu.displayMode(true, false)
  go(menu, 'click-importProfile', 'click-bluetooth')
  assert.equal(menu.settingsPane, 'controllers')
  assert.deepEqual(menu.items.map(row => row.key), ['controllers', 'haptics', 'lights', 'types'])
})

test('P03 window changes and controller loss leave a safe, enabled selection', () => {
  const menu = build()
  go(menu, 'settings', 'click-category-display', 'hover-full')
  assert.equal(menu.layer.focus, 'full')
  assert.equal(menu.action('select', true), 'refocus')
  assert.equal(menu.layer.focus, 'fullAtLaunch')
  assert.equal(menu.settings.fullAtLaunch, false)
  assert.equal(menu.full, false)
  assert.ok(menu.rows[2].disabled && menu.rows[2].detail)
  menu.controllersChanged([null, null, null, null], null, 0)
  assert.equal(menu.pad, false)
  assert.equal(menu.layer.focus, 'fullAtLaunch')
  assert.equal(menu.action('click-full'), 'full')
  menu.displayMode(false, true)
  assert.ok(menu.rows[2].disabled)
  menu.action('select')
  assert.equal(menu.settings.fullAtLaunch, false)
  menu.displayMode(true, false)
  assert.equal(menu.layer.focus, 'full')
  assert.equal(menu.rows[2].label, 'Switch to windowed mode')
  go(menu, 'back', 'back', 'settings')
  assert.equal(menu.full, true)
  assert.equal(menu.settingsPane, 'rail')
})

test('P04 existing profile keys, remapping and explicit clears survive edits and a cold reopen', t => {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'settings-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const settings = { music: 5, previousVolume: 5, chimes: false, haptics: false, lights: false, tvScale: false,
    fullAtLaunch: true, reduced: true }
  const keyboardShortcuts = { controllers: null, settings: { key: '9', modifiers: 1 } }
  const seed = { records: {}, settings, keyboardShortcuts, mutedShops: ['fixture'], updates: { automatic: false } }
  const store = openStorage(base)
  Object.assign(store.values, structuredClone(seed))
  store.write()
  const before = structuredClone(store.values)
  const menu = build('windows-arm64', store)
  assert.equal(shortcut({ code: 'Digit9', key: '9', control: true }, 'home', false, menu), 'settings')
  assert.equal(shortcut({ code: 'Comma', key: ',', control: true }, 'home', false, menu), undefined)
  go(menu, 'settings', 'click-category-accessibility', 'click-reduced', 'click-category-sound', 'click-quieter',
    'click-chimes', 'click-category-display', 'click-tvScale', 'click-fullAtLaunch', 'click-category-controllers',
    'click-haptics', 'click-lights', 'click-exitSettings')
  assert.equal(menu.layer, undefined)
  store.close()
  const second = openStorage(base)
  try {
    const restored = build('windows-arm64', second)
    assert.deepEqual(restored.settings, { music: 4, previousVolume: 4, chimes: true, haptics: true, lights: true,
      tvScale: true, fullAtLaunch: false, reduced: false })
    assert.deepEqual(restored.shortcuts.overrides(), keyboardShortcuts)
    assert.deepEqual(second.values, { ...before, settings: restored.settings })
    go(restored, 'settings')
    assert.equal(restored.layer.focus, 'category-sound')
  } finally { second.close() }
})
