'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ConsoleMenu, preferences } = require('../src/console/menu.cjs')

const game = { id: 'example.test', title: 'Test', hasLog: true, version: '1', entryHash: 'hidden' }
const profiles = [{ id: 'example.test', name: 'Test Pad', version: '1', report: { bytes: 8 } }]
const shop = { name: 'Examples', version: '2', art: {},
  items: { 'example.test': { id: 'example.test', label: 'Test' }, second: { id: 'second', label: 'Second' } },
  shelves: [{ name: 'First', ids: ['example.test', 'second'] }, { name: 'More', ids: ['second'] }] }
function build(target = 'linux-x64', values = {}) {
  return new ConsoleMenu({ game, profiles, media: new Map(), shops: [shop] }, { values, write() {} }, target)
}
function go(menu, ...keys) {
  let last
  for (const key of keys) last = menu.action(key)
  return last
}

test('MENU-04 letters select a Home tool, while G and application shortcuts preserve the prior selection', () => {
  const { shortcut } = require('../src/console/keys.cjs')
  for (const mac of [true, false]) {
    for (const prior of ['game', 'add', 'settings', 'library']) {
      for (const [key, panel] of [['c', 'controllers'], ['v', 'gallery'], ['s', 'stats'], ['g', 'library']]) {
        const menu = build(mac ? 'macos-arm64' : 'linux-x64', { edition: 'universal' })
        menu.point(prior)
        const action = shortcut({ code: 'Key' + key.toUpperCase(), key }, 'home', mac, menu)
        assert.equal(action, panel)
        menu.action(action)
        assert.equal(menu.layer.key, panel)
        menu.action('back')
        assert.equal(menu.focus, key === 'g' ? prior : panel)
        if (key === 'g') continue
        menu.point(prior)
        menu.action(panel, false, true)
        assert.equal(menu.layer.key, panel)
        menu.action('back')
        assert.equal(menu.focus, prior)
      }
    }
  }
})

test('MENU-04 screen reader Tab visits controller choices from either Home entry point', () => {
  const { shortcut } = require('../src/console/keys.cjs')
  for (const tool of [true, false]) {
    const menu = build('linux-arm64')
    menu.screenReader = true
    menu.wireless = {}
    menu.controllersChanged([null, null, null, null], 'virtual')
    const tab = (shift = false) => shortcut({ code: 'Tab', shift }, 'home', false, menu)
    if (tool) go(menu, tab(), 'select')
    else menu.action('controllers', false, true)
    assert.equal(menu.onTool, tool)
    assert.equal(menu.layer.focus, 'order')
    menu.action(tab())
    assert.equal(menu.layer.focus, 'paired')
    menu.action(tab(true))
    assert.equal(menu.layer.focus, 'order')
    menu.action('back')
    assert.equal(tab(), tool ? 'up' : 'down')
    menu.screenReader = false
    menu.action('controllers', false, true)
    assert.equal(tab(), tool ? 'up' : 'down')
  }
})

test('LOG-01 only library, game stats and listing rows return after the Developer Log', () => {
  for (const command of ['details', 'settings', 'gallery', 'stats', 'controllers']) {
    const menu = build()
    menu.action(command)
    const focus = menu.focus
    menu.prepareLog()
    assert.equal(menu.layer, undefined, command)
    assert.equal(menu.focus, focus, command)
  }
  const menu = build()
  go(menu, 'library')
  menu.prepareLog()
  assert.equal(menu.layer.focus, 'libraryGame')
  go(menu, 'select', 'down')
  assert.equal(menu.layer.focus, 'go')
  menu.prepareLog()
  assert.equal(menu.layer.focus, 'log')
  go(menu, 'click-gameStats', 'down')
  const stats = menu.layer
  assert.equal(stats.key, 'gameStats')
  menu.prepareLog()
  assert.equal(menu.layer, stats)
  go(menu, 'home', 'shop', 'click-store-0', 'click-item-0')
  const listing = menu.layer
  assert.equal(listing.key, 'listing')
  menu.prepareLog()
  assert.equal(menu.layer, listing)
})

test('LOG-01 retry a log from its original row and keep the suspended game selected', () => {
  for (const [command, pad] of [['select', true], ['click-log', false], ['details', true], ['log', false]]) {
    const menu = build()
    menu.suspendedID = game.id
    assert.equal(go(menu, 'library', 'select', 'click-log'), 'log')
    const from = menu.layer
    menu.show('logError', { gameID: game.id })
    assert.deepEqual(menu.items.map(item => item.label), ['Try Again', 'Resume', 'Back'])
    assert.equal(menu.layer.focus, 'log')
    assert.equal(menu.action(command, pad), 'log')
    assert.equal(menu.layer, from)
    assert.equal(menu.layer.focus, 'log')
    assert.equal(menu.suspendedID, game.id)
    menu.show('logError', { gameID: game.id })
    menu.action('home')
    assert.equal(menu.layer, from)
  }
})

test('LOG-01 never retry or play the wrong title from a stale log error', () => {
  const menu = build()
  const other = { ...game, id: 'example.other', title: 'Other' }
  menu.home.games = [game, other]
  menu.show('logError', { gameID: other.id })
  assert.equal(menu.view().panel.detail, other.title)
  assert.equal(menu.items[1].label, 'Play')
  assert.equal(menu.action('click-log'), undefined)
  assert.equal(menu.layer, undefined)
  menu.show('logError', { gameID: other.id })
  assert.equal(menu.action('click-play'), undefined)
  assert.equal(menu.layer, undefined)
  menu.show('logError', { gameID: game.id })
  assert.equal(menu.action('click-play'), 'play')
  menu.show('logError', { gameID: game.id })
  menu.home.games = [other]
  assert.deepEqual(menu.items.map(item => item.key), ['back'])
  assert.equal(menu.action('click-play'), undefined)
  assert.equal(menu.action('click-log'), undefined)
  assert.equal(menu.action('select', true), undefined)
  assert.equal(menu.layer, undefined)
  menu.problem('Library', 'Check files')
  assert.deepEqual(menu.items.map(item => item.key), ['back'])
})

test('HOME-03 open only a visible update count and return through Settings without changing the selected cover', () => {
  const menu = build()
  const badge = 'click-updateBadge'
  go(menu, 'right', badge)
  assert.equal(menu.layer, undefined)
  menu.software = { badge: '', canCheck: () => false, items: [], issues: [] }
  go(menu, badge)
  assert.equal(menu.layer, undefined)
  menu.software.badge = '2 updates'
  menu.action(badge, true)
  assert.equal(menu.layer, undefined)
  go(menu, 'settings', badge)
  assert.equal(menu.layer.key, 'settings')
  go(menu, 'back', badge)
  assert.equal(menu.layer.key, 'updates')
  assert.equal(menu.view().panel.detail, '2 updates  ·  Check GitHub for new versions. Open an item to see when it alerts you.')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'updates')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'category-updates')
  go(menu, 'back')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'add')
})

test('HOST-02 remove power and focus an enabled action when the desktop becomes unavailable', () => {
  const menu = build('linux-arm64', {})
  menu.action('power', true)
  assert.equal(menu.layer.key, 'power')
  menu.displayMode(false, true)
  go(menu, 'power', 'settings', 'add')
  assert.equal(menu.layer, undefined)
  menu.displayMode(false, false)
  go(menu, 'add', 'click-manual')
  assert.equal(menu.layer.focus, 'chooseGame')
  menu.displayMode(false, true)
  assert.equal(menu.layer.focus, 'back')
  assert.deepEqual(menu.items.map(row => row.key), ['back'])
  menu.displayMode(true, false)
  assert.equal(menu.action('click-chooseGame'), undefined)
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'shop')
  menu.displayMode(false, false)
  go(menu, 'home', 'details', 'hover-revealGame')
  assert.equal(menu.layer.focus, 'revealGame')
  menu.displayMode(true, false)
  assert.equal(menu.layer.focus, 'play')
  go(menu, 'home', 'settings', 'click-category-keyboard', 'click-keys', 'click-bind-home')
  assert.equal(menu.recording, 'home')
  menu.displayMode(true, true)
  assert.equal(menu.recording, undefined)
})

test('the Mac recommendation is optional, shown once and scoped to this console', () => {
  for (const [action, edition] of [['back', 'universal'], ['select', 'universal'], ['click-getMac', 'mac']]) {
    const values = {}
    const menu = build('macos-arm64', values)
    assert.equal(menu.view().panel.key, 'welcome')
    assert.equal(menu.view().panel.focus, 'continue')
    assert.equal(menu.action('click-game'), undefined)
    assert.equal(menu.action(action), edition === 'mac' ? 'mac' : undefined)
    assert.equal(values.edition, edition)
    assert.equal(menu.view().panel, null)
    assert.equal(build('macos-x64', values).view().panel, null)
    assert.equal(menu.action('select'), 'play')
  }
  assert.equal(build('windows-arm64').view().panel, null)
})

test('MENU-02 separate the current build from the Mac release log and preserve parent focus', () => {
  for (const target of ['macos-x64', 'windows-arm64', 'linux-x64']) {
    const menu = build(target, { edition: 'universal' })
    menu.home.buildID = '1'.repeat(16)
    menu.suspended = true
    go(menu, 'settings', 'click-category-help')
    const rows = menu.view().panel.rows
    assert.deepEqual(rows.map(item => item.key), ['help', 'consoleLog', 'about', 'website'])
    const logRow = rows.find(item => item.key === 'consoleLog')
    assert.equal(logRow.detail, 'Version ' + require('../package.json').version + '  ·  Build ' + menu.home.buildID)
    go(menu, 'click-consoleLog')
    const log = menu.view().panel
    assert.equal(log.title, 'TeleOS Developer Log')
    assert.ok(log.detail.includes(logRow.detail))
    assert.equal(log.releases.length, 25)
    const { version, teleosBuild } = require('../package.json')
    assert.equal(log.releases[0].version, version)
    assert.equal(log.releases[0].build, teleosBuild)
    assert.ok(log.releases[0].detail && log.releases[0].changes.length >= 2)
    assert.equal(log.releases[1].date, 'Jan 1, 2027')
    assert.equal(log.releases[1].version, '3.0.3')
    assert.equal(log.releases[1].build, 100)
    assert.equal(log.releases[2].date, 'Dec 29, 2026')
    assert.deepEqual(log.releases.slice(5).map(row => row.build), Array.from({ length: 20 }, (_, i) => 20 - i))
    assert.equal(log.releases[5].edition, 'TeleOS for Mac')
    assert.equal(log.releases.at(-1).version, '1.0.0')
    assert.equal(menu.layer.focus, 'release-0')
    go(menu, 'previous', 'down', 'next')
    assert.equal(menu.layer.focus, 'release-6')
    go(menu, 'click-release-23', 'right', 'down', 'next')
    assert.equal(menu.layer.focus, 'release-24')
    go(menu, 'up', 'left', 'previous')
    assert.equal(menu.layer.focus, 'release-17')
    go(menu, 'back', 'select', 'select')
    assert.equal(menu.layer.key, 'settings')
    assert.equal(menu.layer.focus, 'consoleLog')
    menu.shortcuts.assign('home', { key: 'j', modifiers: 3 })
    menu.shortcuts.assign('fullScreen', null)
    go(menu, 'click-help')
    const help = menu.view().panel
    assert.equal(help.title, menu.mac ? 'Controls & AirPlay' : 'Controls & Display')
    const tips = help.guide.flat().join(' ')
    assert.ok(tips.includes(menu.shortcuts.hint('home')))
    assert.ok(!tips.includes('F11'))
    assert.ok(tips.includes('F6'))
    assert.equal(tips.includes('AirPlay'), menu.mac)
    go(menu, 'select')
    assert.equal(menu.layer.key, 'settings')
    assert.equal(menu.layer.focus, 'help')
    assert.ok(menu.suspended)
    assert.deepEqual(menu.history.records, {})
  }
})

test('MENU-06 edit, cancel, clear and reset shortcuts without losing settings position', () => {
  const values = {}
  const menu = build('windows-x64', values)
  go(menu, 'settings', 'click-category-keyboard', 'click-keys', 'select')
  assert.equal(menu.recording, 'home')
  assert.equal(menu.action('click-clear-home', true), undefined)
  assert.equal(menu.recording, 'home')
  menu.record({ code: 'ControlLeft' })
  assert.equal(menu.layer.error, undefined)
  menu.record({ code: 'KeyQ', control: true })
  assert.match(menu.layer.error, /reserved for Quit/)
  menu.record({ code: 'KeyK', control: true })
  assert.match(menu.layer.error, /already used/)
  menu.record({ code: 'Escape' })
  assert.equal(menu.recording, undefined)
  assert.equal(values.keyboardShortcuts, undefined)
  go(menu, 'select')
  menu.record({ code: 'Backspace' })
  assert.deepEqual(values.keyboardShortcuts, { home: null })
  go(menu, 'down', 'down', 'select')
  menu.record({ code: 'KeyH', control: true })
  assert.equal(menu.view().shortcuts.controllers, 'Ctrl+H')
  assert.deepEqual(build('windows-arm64', values).view().shortcuts, menu.view().shortcuts)
  go(menu, 'click-reset-home')
  assert.equal(menu.recording, 'home')
  assert.match(menu.layer.error, /already used/)
  assert.equal(values.keyboardShortcuts.home, null)
  go(menu, 'back', 'down', 'down', 'right', 'right', 'select')
  assert.equal(menu.layer.focus, 'bind-controllers')
  assert.deepEqual(values.keyboardShortcuts, { home: null })
  go(menu, 'click-restoreShortcuts')
  assert.equal(menu.layer.focus, 'bind-home')
  assert.equal(values.keyboardShortcuts, undefined)
  go(menu, 'select', 'click-bind-home')
  assert.equal(menu.recording, undefined)
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'keys')
})

test('MENU-06 while recording, pointer controls stay explicit and keyboard hints follow the desktop', () => {
  for (const target of ['macos-arm64', 'windows-x64', 'linux-arm64']) {
    const menu = build(target, { edition: 'universal' })
    go(menu, 'settings', 'click-category-keyboard', 'click-keys')
    const panel = () => menu.view().panel
    const mac = target.startsWith('macos')
    assert.ok(panel().detail.includes((mac ? '⌘ Return' : 'Ctrl+Enter') + ' and Home'))
    assert.match(panel().help, /Right-click a cover/)
    go(menu, 'select', 'down', 'hover-bind-controllers')
    assert.equal(menu.recording, 'home')
    assert.equal(menu.layer.focus, 'bind-home')
    assert.match(panel().help, /Delete.*Escape/)
    go(menu, 'click-bind-controllers')
    assert.equal(menu.recording, 'controllers')
    assert.equal(panel().detail, 'Press a shortcut with ' + (mac ? '⌘' : 'Ctrl') + ' for Controllers.')
    go(menu, 'click-clear-controllers')
    assert.equal(menu.recording, undefined)
    assert.equal(menu.shortcuts.hint('controllers'), 'None')
    go(menu, 'select', 'click-reset-controllers')
    assert.equal(menu.recording, undefined)
    assert.equal(menu.shortcuts.hint('controllers'), mac ? '⌘K' : 'Ctrl+K')
    go(menu, 'click-clear-home', 'select', 'click-restoreShortcuts')
    assert.equal(menu.layer.focus, 'bind-home')
    assert.equal(menu.recording, undefined)
    assert.deepEqual(menu.shortcuts.overrides(), {})
  }
})

test('HOME-02 the twentieth game leads to All Games only when there are more covers', () => {
  for (const count of [19, 20, 21, 150]) {
    const menu = build()
    const games = menu.home.games = Array.from({ length: count }, (_, i) =>
      ({ ...game, id: 'example.g' + i, title: 'Game ' + (count - i) }))
    menu.startShelf()
    const last = Math.min(20, count) - 1
    for (let i = 0; i < last; i++) menu.action('right', true)
    assert.equal(menu.contextGame, games[last])
    assert.equal(menu.view().cards.length, last + 1)
    assert.equal(menu.view().gameCount, count)
    menu.action('right', true)
    if (count > 20) {
      assert.equal(menu.focus, 'allGames')
      assert.equal(menu.contextGame, undefined)
      go(menu, 'details', 'log')
      assert.equal(menu.layer, undefined)
      menu.action('select', true)
      assert.equal(menu.layer.key, 'library')
      assert.equal(menu.layer.focus, 'libraryGame-19')
      assert.equal(menu.contextGame, games[19])
      menu.action('down', true)
      assert.equal(menu.contextGame, games[20])
      go(menu, 'select', 'down', 'select')
      assert.equal(menu.focus, 'game-19')
      assert.equal(menu.view().cards[19].title, games[20].title)
      assert.equal(menu.contextGame, games[20])
      assert.equal(menu.action('select', true), 'play')
      assert.deepEqual(menu.games, games)
      go(menu, 'wheelNext', 'select', 'right', 'back', 'click-allGames')
      assert.equal(menu.order, 1)
      assert.equal(menu.contextGame, menu.libraryGames[19])
      go(menu, 'back')
      assert.equal(menu.focus, 'allGames')
      go(menu, 'down', 'down', 'select')
      assert.equal(menu.layer.focus, 'libraryGame')
      assert.equal(menu.libraryGames.length, count)
      go(menu, 'back', 'up', 'up', 'right')
    }
    assert.equal(menu.focus, 'add')
    menu.action('right', true)
    assert.equal(menu.focus, 'add')
    menu.action('select', true)
    assert.equal(menu.layer.key, 'shop')
  }
})

test('HOME-02 all eight orders keep the twentieth shortcut separate from the footer', () => {
  const { orders } = require('../src/console/history.cjs')
  assert.equal(orders.length, 8)
  for (const count of [20, 21, 63]) {
    const menu = build()
    const games = menu.home.games = Array.from({ length: count }, (_, i) => ({
      ...game, title: 'Entry ' + (count - i), id: 'fixture.game' + i, maxPlayers: 1 + i % 4,
      updated: i % 3 === 0 ? '2026-01-03' : undefined
    }))
    menu.startShelf()
    const pad = (...keys) => { for (const key of keys) menu.action(key, true) }
    pad('down', 'down', 'select')
    for (const [order, label] of orders.entries()) {
      assert.equal(menu.layer.key, 'library')
      assert.equal(menu.view().panel.order, label)
      assert.equal(menu.layer.focus, 'libraryGame')
      assert.equal(menu.contextGame, menu.libraryGames[0])
      const sorted = menu.libraryGames
      pad('back', 'up', 'up')
      for (let i = 0; i < 22; i++) pad('left')
      for (let i = 0; i < 19; i++) pad('right')
      assert.equal(menu.contextGame, games[19])
      pad('right')
      if (count > 20) {
        assert.equal(menu.focus, 'allGames')
        pad('select')
        assert.equal(menu.layer.focus, 'libraryGame-19')
        assert.equal(menu.contextGame, sorted[19])
        assert.equal(menu.order, order)
        pad('back')
        assert.equal(menu.focus, 'allGames')
        pad('right')
      }
      assert.equal(menu.focus, 'add')
      pad('down', 'down', 'select')
      assert.equal(menu.layer.focus, 'libraryGame')
      assert.equal(menu.contextGame, sorted[0])
      assert.deepEqual(menu.games, games)
      pad('right')
    }
    assert.equal(menu.order, 0)
  }
})

test('HOME-08 refresh and resume preserve valid covers when the shelf grows or shrinks', () => {
  const menu = build()
  const games = menu.home.games = Array.from({ length: 30 }, (_, i) =>
    ({ ...game, id: 'example.g' + i, title: 'Card ' + i }))
  menu.suspendedID = games[28].id
  menu.homeShelf()
  assert.equal(menu.focus, 'game-19')
  assert.equal(menu.view().cards.at(-1).suspended, true)
  assert.equal(menu.action('select'), 'play')
  menu.suspended = false
  menu.point('allGames')
  menu.home.games = games.slice(0, 20)
  menu.realign(games[28].id)
  assert.equal(menu.cards.includes('allGames'), false)
  assert.equal(menu.contextGame, games[0])
  assert.equal(menu.focus, 'game')
  assert.equal(menu.point('allGames'), false)
  menu.home.games = []
  menu.realign(games[0].id)
  assert.equal(menu.focus, 'add')
})

test('HOME-02 stop at shelf edges and restore shortcut when leaving All Games', () => {
  const menu = build()
  assert.equal('entryHash' in menu.view().game, false)
  go(menu, 'right', 'right')
  assert.equal(menu.focus, 'add')
  go(menu, 'down', 'right', 'down', 'right')
  assert.equal(menu.focus, 'library')
  go(menu, 'back')
  assert.equal(menu.focus, 'gallery')
  go(menu, 'up')
  assert.equal(menu.focus, 'add')
  go(menu, 'back', 'left')
  assert.equal(menu.focus, 'game')
  go(menu, 'hover-full')
  assert.equal(menu.action('select', true), undefined)
  assert.equal(menu.focus, 'settings')
  menu.action('right', true)
  assert.equal(menu.focus, 'settings')
})

test('HOME-08 a controller leaving the display shortcut returns from Details and Close to Settings', () => {
  for (const [action, panel] of [['details', 'details'], ['close', 'confirmClose']]) {
    for (const pad of [false, true]) {
      const menu = build()
      menu.suspendedID = game.id
      go(menu, 'hover-full')
      menu.action(action, pad)
      assert.equal(menu.layer.key, panel)
      menu.action('back', pad)
      assert.equal(menu.layer, undefined)
      assert.equal(menu.focus, pad ? 'settings' : 'full')
      assert.equal(menu.suspendedID, game.id)
    }
  }
  const menu = build()
  go(menu, 'right', 'hover-full')
  menu.action('details', true)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.card, 'add')
  assert.equal(menu.focus, 'settings')
})

test('HOME-03 Add Game follows the active input and goes straight to Discover from a controller', () => {
  const menu = build()
  go(menu, 'right')
  menu.action('select', true)
  assert.equal(menu.layer.key, 'shop')
  menu.action('back', true)
  assert.equal(menu.focus, 'shop')
  menu.action('up', true)
  assert.equal(menu.focus, 'add')
  menu.action('select', false)
  assert.equal(menu.layer.key, 'add')
  assert.equal(menu.layer.focus, 'shop')
})

test('HOME-13 and SHOP-05 Discover replaces Add Game and returns to its Home shortcut', () => {
  for (const library of [false, true]) {
    for (const pad of [false, true]) {
      const menu = build()
      if (library) go(menu, 'library', 'down')
      else go(menu, 'right')
      assert.equal(menu.layer?.focus || menu.focus, 'add')
      menu.action('select', pad)
      if (!pad) {
        assert.equal(menu.layer.key, 'add')
        menu.action('select')
      }
      assert.equal(menu.layer.key, 'shop')
      menu.action('back', pad)
      assert.equal(menu.layer, undefined)
      assert.equal(menu.focus, 'shop')
      menu.action('up', pad)
      assert.equal(menu.focus, library ? 'game' : 'add')
    }
  }
})

test('SHOP-05 Manage Shops restores Settings and then the invoking gear', () => {
  const menu = build()
  go(menu, 'click-settings', 'click-category-shops', 'click-shops', 'back')
  assert.equal(menu.layer.key, 'settings')
  assert.equal(menu.layer.focus, 'shops')
  menu.action('back')
  assert.equal(menu.layer.focus, 'category-shops')
  menu.action('back')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'settings')
})

test('HOME-13 Add Game explains each source and when a desktop is required', () => {
  const menu = build()
  go(menu, 'add')
  const rows = () => menu.view().panel.rows
  assert.deepEqual(rows().map(row => row.label), ['Discover', 'Add Manually…'])
  assert.equal(rows()[0].detail, 'Browse games in your shops.')
  assert.equal(rows()[1].detail, 'Choose a local cartridge or enter a GitHub repository URL.')
  assert.ok(rows()[1].desktopOnly && !rows()[1].disabled)
  assert.equal(menu.point('manual'), true)
  menu.displayMode(true, false)
  assert.equal(menu.layer.focus, 'shop')
  assert.ok(rows()[1].disabled)
  assert.equal(rows()[1].detail, 'Use a keyboard or mouse in a normal window.')
  go(menu, 'click-manual')
  assert.equal(menu.layer.key, 'add')
  menu.displayMode(false, false)
  assert.equal(rows()[1].disabled, false)
  menu.action('down', true)
  assert.ok(rows()[1].disabled)
  assert.equal(menu.layer.focus, 'shop')
  go(menu, 'down', 'select')
  assert.equal(menu.layer.key, 'manual')
  assert.equal(menu.layer.focus, 'chooseGame')
})

test('HOME-08 switching to a pad cannot activate a replacement for a desktop row', () => {
  for (const [panel, key, replacement] of [
    ['details', 'revealGame', 'play'], ['add', 'manual', 'shop'],
    ['types', 'importProfile', 'profile-0'], ['types', 'openProfiles', 'profile-0']
  ]) {
    const menu = build()
    menu.show(panel)
    assert.equal(menu.point(key), true)
    assert.equal(menu.action('select', true), 'refocus')
    assert.equal(menu.layer.key, panel)
    assert.equal(menu.layer.focus, replacement)
    assert.equal(menu.items.some(item => item.key === key), false)
    if (panel === 'details') assert.equal(menu.action('select', true), 'play')
  }
  const values = {}
  const welcome = build('macos-arm64', values)
  assert.equal(welcome.point('getMac'), true)
  assert.equal(welcome.action('select', true), 'refocus')
  assert.equal(welcome.layer.key, 'welcome')
  assert.equal(welcome.layer.focus, 'continue')
  assert.equal(values.edition, undefined)
  welcome.action('select', true)
  assert.equal(values.edition, 'universal')
})

test('HOME-08 a first directional pad press starts at the actual desktop row', () => {
  for (const [start, command, expected] of [
    ['importProfile', 'up', 'profile-1'], ['importProfile', 'down', 'refreshTypes'],
    ['openProfiles', 'up', 'refreshTypes'], ['openProfiles', 'down', 'refreshTypes']
  ]) {
    const menu = build()
    menu.home.profiles = [...profiles, { ...profiles[0], id: 'example.two', name: 'Second Pad' }]
    go(menu, 'settings', 'click-category-controllers', 'click-types')
    assert.equal(menu.point(start), true)
    menu.action(command, true)
    assert.equal(menu.layer.focus, expected)
  }
})

test('HOME-08 and HOME-12 Home selects the suspended cover or the first game when leaving a panel', () => {
  for (const suspended of [true, false]) {
    for (const pad of [true, false]) {
      const menu = build()
      const current = { ...game, id: 'example.running', title: 'Running' }
      const last = { ...game, id: 'example.last', title: 'Last' }
      menu.home.games = [game, current, last]
      if (suspended) menu.suspendedID = current.id
      menu.shelf(last.id)
      go(menu, 'settings', 'down')
      assert.equal(menu.action('home', pad), undefined)
      assert.equal(menu.layer, undefined)
      assert.equal(menu.focus, menu.card)
      assert.equal(menu.home.game.id, suspended ? current.id : game.id)
      assert.equal(menu.action('select', pad), 'play')
    }
  }
})

test('MENU-06 on a controller Back cancels a binding and Home leaves the panel', () => {
  const menu = build()
  go(menu, 'settings', 'click-category-keyboard', 'click-keys', 'click-bind-controllers')
  menu.action('back', true)
  assert.equal(menu.layer.key, 'keys')
  assert.equal(menu.layer.focus, 'bind-controllers')
  assert.equal(menu.recording, undefined)
  go(menu, 'select')
  assert.equal(menu.recording, 'controllers')
  menu.action('home', true)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, menu.card)
  assert.deepEqual(menu.shortcuts.overrides(), {})
})

test('HOME-08 and HOME-12 retain parent selection and require a deliberate confirmation', () => {
  const menu = build()
  menu.suspended = true
  go(menu, 'library', 'select', 'click-gameStats', 'back')
  assert.equal(menu.layer.key, 'libraryGame')
  assert.equal(menu.layer.focus, 'gameStats')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'libraryGame')
  go(menu, 'back', 'details', 'click-close')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.action('select'), undefined)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'game')
  assert.equal(menu.suspended, true)
  assert.equal(go(menu, 'details', 'click-close', 'down', 'select'), 'close')
  menu.shelf()
  assert.equal(go(menu, 'home'), 'play')
  menu.phase = 'loading'
  assert.equal(go(menu, 'home'), 'cancel')
  assert.equal(go(menu, 'click-confirmQuit'), undefined)
})

test('HOST-05 Power is reachable above the shelf and only controller input needs a disconnect warning', () => {
  for (const full of [false, true]) {
    const menu = build()
    menu.displayMode(full, false)
    const pad = command => menu.action(command, true)
    assert.equal(go(menu, 'power'), 'powerOff')
    assert.equal(menu.layer, undefined)
    pad('up')
    assert.equal(menu.focus, 'power')
    pad('down')
    assert.equal(menu.focus, menu.card)
    pad('up')
    pad('select')
    assert.match(menu.view().panel.text, /try to disconnect supported controllers/)
    assert.equal(menu.layer.focus, 'back')
    const stale = menu.layer.action
    pad('select')
    assert.equal(menu.layer.focus, 'back')
    menu.layer.selectAfter = 0
    pad('select')
    assert.equal(menu.layer, undefined)
    pad('select')
    assert.equal(go(menu, 'click-' + stale), undefined)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(go(menu, 'click-confirmQuit'), undefined)
    pad('down')
    assert.equal(pad('select'), undefined)
    menu.layer.selectAfter = 0
    assert.equal(pad('select'), 'powerOff')
    pad('back')
    menu.suspended = true
    go(menu, 'power')
    assert.match(menu.view().panel.text, /unsaved progress/)
    assert.doesNotMatch(menu.view().panel.text, /disconnect/)
    assert.equal(menu.layer.focus, 'back')
    assert.equal(go(menu, 'down', 'select'), 'powerOff')
  }
})

test('HOME-08 closing a player or paired devices restores the first available Controllers row', () => {
  for (const pad of [false, true]) {
    const menu = build()
    menu.wireless = { rows: () => [] }
    menu.controllersChanged([null, null, null, { name: 'Player Four' }], 'virtual')
    go(menu, 'controllers', 'click-player-3', 'click-test')
    menu.action('back', pad)
    assert.equal(menu.layer.key, 'player')
    assert.equal(menu.layer.index, 3)
    assert.equal(menu.layer.focus, 'test')
    menu.action('back', pad)
    assert.equal(menu.layer.key, 'controllers')
    assert.equal(menu.layer.focus, 'order')
    go(menu, 'click-paired')
    assert.equal(menu.layer.key, 'paired')
    menu.action('back', pad)
    assert.equal(menu.layer.focus, 'order')
    go(menu, 'click-types', 'click-importProfile', 'click-bluetooth', 'click-lights')
    assert.equal(menu.layer.key, 'controllers')
    assert.equal(menu.layer.focus, 'order')
    assert.equal(menu.settings.lights, true)
  }
  const menu = build()
  menu.wireless = { rows: () => [] }
  go(menu, 'controllers', 'click-paired', 'back')
  assert.equal(menu.layer.focus, 'paired')
})

test('PAD-09 order selects sparse sources, all destinations and cancels an interrupted move', () => {
  const menu = build()
  const one = { name: 'Game Controller', switchLayout: false }
  const four = { name: 'Switch Layout Controller', switchLayout: true, power: { status: 3, percent: 74 } }
  go(menu, 'controllers')
  assert.equal(menu.layer.focus, 'back')
  menu.controllersChanged([one, null, null, four], 'virtual')
  assert.equal(menu.view().panel.rows[4].battery.label, '74% · Charging')
  go(menu, 'click-order')
  assert.deepEqual(menu.items.map(item => item.key), ['seat-0', 'seat-3', 'back'])
  go(menu, 'down', 'select')
  assert.equal(menu.layer.focus, 'seat-0')
  assert.deepEqual(go(menu, 'click-seat-1'), { type: 'reorder', from: 3, to: 1 })
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'seat-3')
  go(menu, 'select')
  menu.controllersChanged([one, null, null, null], 'virtual', 3)
  assert.equal(menu.layer.source, undefined)
  assert.equal(menu.layer.focus, 'seat-0')
  go(menu, 'back', 'click-player-0', 'select')
  assert.equal(menu.layer.key, 'test')
  assert.equal(menu.view().panel.tester.name, 'Game Controller')
  menu.controllersChanged([null, null, null, null], 'virtual', 0)
  assert.equal(menu.layer.key, 'player')
  assert.match(menu.view().panel.detail, /Controller disconnected.*wake it/)
  go(menu, 'select')
  assert.equal(menu.layer.key, 'controllers')
  assert.equal(menu.layer.focus, 'order')
  go(menu, 'select')
  assert.match(menu.view().panel.detail, /wake a paired controller/)
  assert.equal(menu.layer.focus, 'back')
})

test('PAD-09 a seat change cancels a pending swap while a status update leaves it in place', () => {
  const menu = build()
  const one = { name: 'One', rumble: true, power: { status: 3, percent: 80 } }
  const two = { name: 'Two' }
  const other = { name: 'New controller' }
  const update = (a, b, c, lost) => menu.controllersChanged([a, b, c, null], 'virtual', lost)
  const panel = () => menu.view().panel
  update(one, two, null)
  go(menu, 'controllers', 'click-order')
  assert.match(panel().detail, /Select a controller.*Press X on any controller/)
  assert.equal(panel().rows[0].battery, undefined)
  assert.equal(panel().rows[0].rumble, undefined)
  go(menu, 'click-seat-1')
  assert.match(panel().detail, /Player 2.*swap/)
  assert.deepEqual(panel().rows.slice(0, 4).map(r => r.value), ['Swap', 'Keep', 'Move here', 'Move here'])
  assert.equal(panel().rows[2].detail, 'Open seat')
  assert.equal(panel().rows[2].lights, false)
  update({ ...one, power: { status: 4 } }, two, null)
  assert.equal(menu.layer.source, 1)
  update(one, two, other)
  assert.equal(menu.layer.source, undefined)
  assert.equal(menu.layer.focus, 'seat-0')
  assert.match(panel().detail, /Player 3 connected/)
  go(menu, 'click-seat-1')
  update(one, two, null, 2)
  assert.equal(menu.layer.source, undefined)
  assert.match(panel().detail, /Player 3 disconnected/)
  go(menu, 'click-seat-1')
  update(other, two, null, 0)
  assert.equal(menu.layer.source, undefined)
  assert.equal(panel().rows[0].detail, other.name)
  menu.action('down', true)
  assert.equal(menu.pad, true)
  update(null, null, null, 1)
  assert.equal(menu.pad, false)
  assert.equal(menu.layer.focus, 'back')
  assert.doesNotMatch(panel().detail, /Press X/)
})

test('PAD-11 a retired paired row returns to a safe control even when the desktop becomes unavailable', () => {
  const { Wireless } = require('../src/console/wireless.cjs')
  const menu = build()
  const host = { active: true, ready: true, menu, window: { isDestroyed: () => false,
    isFullScreen: () => false, isMinimized: () => false } }
  const wireless = menu.wireless = new Wireless(host, { list: true, change: true, settings: true })
  wireless.rows = () => [{ key: 'pair-other', label: 'Other device', value: 'Connect' }]
  go(menu, 'controllers', 'click-paired')
  menu.layer.focus = 'pair-retired'
  assert.equal(wireless.syncDesktop(), true)
  assert.equal(menu.layer.focus, 'refreshPairs')
  menu.pad = true
  assert.equal(wireless.syncDesktop(), false)
  assert.deepEqual(menu.items.map(row => row.key), ['back'])
  assert.equal(menu.layer.focus, 'back')
  menu.pad = false
  assert.equal(wireless.syncDesktop(), true)
  assert.equal(menu.layer.focus, 'refreshPairs')
})

test('PAD-01 Controller Types distinguishes personal profiles and window-only actions', () => {
  const menu = build()
  menu.home.profiles = [{ ...profiles[0], bundled: true, driver: 'switch-pro', report: undefined },
    { ...profiles[0], device: { transport: 'USB' } }]
  go(menu, 'settings', 'click-category-controllers', 'click-types')
  const panel = () => menu.view().panel
  assert.match(panel().detail, /Refresh after editing/)
  const [first, second] = panel().rows
  assert.equal(first.personal, false)
  assert.equal(first.detail, 'Bluetooth  ·  v1')
  assert.equal(second.personal, true)
  assert.equal(second.detail, 'USB HID  ·  v1')
  assert.equal(first.value, 'Built in')
  assert.equal(second.value, 'Personal')
  assert.deepEqual(menu.items.slice(2).map(row => row.key), ['importProfile', 'refreshTypes', 'openProfiles'])
  menu.pad = true
  assert.deepEqual(panel().rows.filter(row => row.desktopOnly && row.disabled).map(row => row.key),
    ['importProfile', 'openProfiles'])
  menu.home.profileIssues = ['Check a mapping']
  assert.equal(panel().detail, 'Check a mapping')
  assert.equal(panel().rows[0].key, 'profileIssues')
  go(menu, 'back')
  assert.equal(menu.layer.focus, 'types')
})

test('MENU-01 separate music buttons adjust one step only on Settings and the main label cycles', () => {
  const values = {}
  const menu = build('linux-arm64', values)
  go(menu, 'click-quieter', 'settings')
  assert.equal(menu.view().panel.rows[0].value, '2 / 5')
  go(menu, 'right', 'down', 'right')
  assert.equal(menu.layer.focus, 'chimes')
  go(menu, 'click-louder')
  assert.equal(menu.layer.focus, 'music')
  assert.equal(menu.settings.music, 3)
  go(menu, 'left', 'click-quieter', 'click-quieter', 'click-quieter')
  assert.equal(menu.view().panel.rows[0].value, 'Off')
  go(menu, ...Array(6).fill('click-louder'))
  assert.equal(menu.settings.music, 5)
  go(menu, 'select')
  assert.equal(menu.settings.music, 0)
  menu.action('click-louder', true)
  assert.equal(menu.settings.music, 0)
  go(menu, 'click-category-keyboard', 'click-keys', 'click-louder')
  assert.equal(menu.settings.music, 0)
  const reopened = build('linux-arm64', values)
  go(reopened, 'mute')
  assert.equal(reopened.settings.music, 5)
})

test('HOME-08 side presses cannot move a vertical confirmation away from Cancel', () => {
  const menu = build()
  for (const page of ['confirmClose', 'confirmSwitch', 'quit', 'power']) {
    menu.show(page, { action: 'confirmPower-1' })
    assert.equal(menu.layer.focus, 'back')
    go(menu, 'right', 'next', 'right')
    assert.equal(menu.layer.focus, 'back')
    go(menu, 'select')
    assert.equal(menu.layer, undefined)
  }
})

test('MENU-01 volume, restore and toggles respect defaults, bounds and persistence', () => {
  const values = {}
  const menu = build('linux-arm64', values)
  assert.deepEqual(preferences({ music: -1, reduced: 1 }), menu.settings)
  go(menu, 'settings', 'right', 'left', 'left', 'left')
  assert.equal(menu.settings.music, 0)
  go(menu, 'right', 'right', 'right', 'back', 'back', 'mute', 'mute')
  assert.equal(menu.settings.music, 3)
  go(menu, 'settings', 'click-category-accessibility', 'click-reduced', 'click-category-sound', 'click-chimes',
    'click-category-display', 'click-tvScale')
  const next = build('linux-arm64', values)
  assert.equal(next.settings.reduced, true)
  assert.equal(next.settings.chimes, false)
  assert.equal(next.settings.tvScale, false)
  assert.equal(next.settings.haptics, true)
})

test('STAT-03 navigate days, periods and filters without moving the shelf', () => {
  const menu = build()
  menu.show('stats', { cursor: '2024-02-29' })
  assert.equal(menu.view().panel.calendar.data.length, 42)
  go(menu, 'next')
  assert.equal(menu.view().panel.calendar.period, 'Month')
  go(menu, 'left', 'up')
  assert.equal(menu.layer.cursor, '2024-03-21')
  assert.equal(menu.view().panel.calendar.period, 'Day')
  go(menu, 'select', 'select', 'details')
  assert.equal(menu.view().panel.calendar.period, 'All time')
  assert.equal(menu.layer.filter, game.id)
  const date = menu.view().panel.calendar.data[5].key
  go(menu, 'day-5', 'day-99')
  assert.equal(menu.layer.cursor, date)
  assert.equal(menu.view().panel.calendar.period, 'Day')
  go(menu, 'back')
  assert.equal(menu.focus, 'game')
})

test('STAT-03 controller switches panes, scrolls by game and leaves the selected day alone', () => {
  const menu = build()
  const pad = (...commands) => commands.forEach(key => menu.action(key, true))
  menu.history.records = Object.fromEntries(Array.from({ length: 16 }, (_, i) =>
    ['retired' + i, { title: 'Archived ' + i, days: { '2024-02-29': (16 - i) * 1000 } }]))
  menu.show('stats', { cursor: '2024-02-29' })
  pad('select')
  assert.equal(menu.view().panel.calendar.totalsFocused, true)
  assert.equal(menu.layer.period, 0)
  pad('right', 'right', ...Array(20).fill('down'))
  assert.equal(menu.layer.period, 2)
  assert.equal(menu.layer.cursor, '2024-02-29')
  assert.equal(menu.layer.rank, 'retired15')
  assert.ok(menu.view().panel.calendar.ranking.at(-1).focused)
  pad('up', 'select')
  assert.equal(menu.layer.filter, 'retired14')
  pad('select')
  assert.equal(menu.layer.filter, null)
  assert.ok(menu.view().panel.calendar.ranking[14].focused)
  pad('right', 'select', 'up')
  assert.equal(menu.layer.rank, undefined)
  assert.equal(menu.layer.period, 0)
  pad('back', 'left', 'select', 'down', 'select')
  assert.equal(menu.layer.cursor, '2024-02-28')
  assert.equal(menu.layer.rank, undefined)
  assert.equal(menu.layer.totals, true)
  pad('back', 'back')
  assert.equal(menu.layer, undefined)
})

test('STAT-03 speak compact durations in full while totals retain seconds', () => {
  const menu = build()
  menu.history.records = { [game.id]: { title: game.title, days: { '2024-02-29': 12000 } } }
  menu.show('stats', { cursor: '2024-02-29', period: 0 })
  const { data, total, ranking, spoken } = menu.view().panel.calendar
  assert.equal(total, '12s')
  assert.equal(spoken, '12 seconds')
  assert.equal(ranking[0].time, '12s')
  assert.equal(ranking[0].spoken, '12 seconds')
  assert.equal(data.find(day => day.key === '2024-02-29').time, '<1m')
  for (const day of data) {
    const expected = day.key === '2024-02-29' ? 'Less than a minute' : 'No play time'
    assert.ok(day.label.endsWith(', ' + expected), day.label)
  }
})

test('STAT-03 select periods, focus a ranked title, clear a filter and return to Today', () => {
  const menu = build()
  menu.history.records = {
    [game.id]: { title: 'Previous title', days: { '2026-03-04': 90000 } },
    retired: { title: 'Archived', days: { '2026-03-04': 30000, '2026-03-05': 120000 } }
  }
  menu.show('stats', { cursor: '2026-03-04' })
  const calendar = () => menu.view().panel.calendar
  assert.equal(calendar().total, '2m')
  assert.deepEqual(calendar().ranking.map(item => item.share), [.75, .25])
  go(menu, 'rank-1')
  assert.equal(menu.view().panel.detail, 'Archived')
  assert.equal(calendar().total, '30s')
  go(menu, 'rank-0', 'rank-9999', 'period-1')
  assert.equal(menu.layer.filter, 'retired')
  assert.equal(calendar().activeDays, 2)
  go(menu, 'rank-1', 'period-2')
  assert.equal(menu.layer.filter, null)
  assert.equal(calendar().selected, 'Since your first game')
  assert.deepEqual(calendar().ranking.map(item => item.title), ['Archived', game.title])
  go(menu, 'details', 'details', 'details')
  assert.equal(menu.layer.filter, null)
  menu.action('close', true)
  assert.ok(calendar().data.find(day => day.today && day.key === calendar().cursor))
  assert.equal(calendar().period, 'Day')
  menu.show('stats', { cursor: '0001-01-01' })
  go(menu, 'previous', 'left')
  assert.equal(menu.layer.cursor, '0001-01-01')
  menu.show('stats', { cursor: '9999-12-31' })
  go(menu, 'next', 'right')
  assert.equal(menu.layer.cursor, '9999-12-31')
})

test('MENU-04 M toggles only the selected shop, never overrides a global mute or plays on Wishlist', () => {
  const values = {}
  const catalog = { ...shop, id: 'example.test', art: { music: 'shop.mp3' } }
  const menu = build('windows-arm64', values)
  menu.home.shops = [catalog]
  go(menu, 'shop')
  assert.equal(menu.view().shopMusic, 'shop.mp3')
  assert.equal(menu.action('shopMute'), 'shopMusicOff')
  assert.equal(menu.view().shopMusic, null)
  assert.equal(menu.settings.music, 2)
  const reopened = build('windows-arm64', values)
  reopened.home.shops = [catalog]
  go(reopened, 'shop')
  assert.equal(reopened.view().shopMusic, null)
  assert.equal(reopened.action('click-shopMute'), 'shopMusicOn')
  assert.equal(reopened.view().shopMusic, 'shop.mp3')
  go(reopened, 'details')
  assert.equal(reopened.view().shopMusic, null)
  assert.equal(reopened.action('shopMute'), undefined)
  go(reopened, 'back')
  reopened.volume(0)
  assert.equal(reopened.action('shopMute'), 'mutedHome')
  assert.deepEqual(values.mutedShops, [])
})

test('SHOP-05 repeated listings, local wishes, empty states and no unbundled launches', () => {
  const values = {}
  const menu = build('windows-x64', values)
  go(menu, 'shop', 'select', 'right', 'select')
  assert.equal(menu.layer.id, 'second')
  assert.equal(menu.action('click-play'), undefined)
  go(menu, 'click-wish', 'back', 'down')
  assert.equal(menu.view().panel.shop.cards[0].saved, true)
  const next = build('windows-x64', values)
  go(next, 'shop', 'details')
  assert.equal(next.view().panel.shop.cards.length, 1)
  go(next, 'select', 'click-wish', 'back')
  assert.equal(next.view().panel.shop.cards.length, 0)
  go(next, 'back', 'select')
  assert.equal(next.layer.focus, 'item-1')
  go(next, 'left', 'select')
  assert.equal(next.action('click-play'), 'play')
  next.home.shops = []
  next.shelf()
  go(next, 'shop')
  assert.equal(next.layer.focus, 'openManager')
  go(next, 'select')
  assert.equal(next.layer.key, 'shops')
  go(next, 'back', 'up')
  assert.equal(next.layer.focus, 'wishlist')
  go(next, 'down')
  assert.equal(next.layer.focus, 'openManager')
  assert.equal(next.action('details'), undefined)
  assert.equal(next.layer.key, 'shopWishes')
})

test('HOST-08 preserve four charge bands, separate critical and charging status and round the battery glyph', () => {
  const { battery } = require('../src/console/controller-panels.cjs')
  assert.equal(battery({ status: 2, percent: 50 }), undefined)
  assert.equal(battery({ status: 1, percent: -1 }), undefined)
  assert.deepEqual(battery({ status: 3, percent: -1 }),
    { fill: null, critical: false, charging: true, label: 'Charging' })
  assert.deepEqual(battery({ status: 4, percent: -1 }),
    { fill: null, critical: false, charging: false, label: 'Full' })
  assert.equal(battery({ status: 4, percent: 99 }).label, '99% · Full')
  assert.equal(battery({ status: 4, bars: 4 }).label, '4/4 · Full')
  for (let percent = 0; percent <= 100; percent++) {
    const result = battery({ status: 1, percent })
    assert.equal(result.fill, Math.round(percent / 25))
    assert.equal(result.critical, percent <= 10)
    assert.equal(result.label, percent + '%' + (percent <= 10 ? ' · Critical' : ''))
  }
  for (let bars = 0; bars <= 4; bars++) {
    for (const status of [1, 3]) {
      const result = battery({ status, bars })
      assert.equal(result.fill, bars)
      assert.equal(result.label, bars + '/4' + (status === 3 ? ' · Charging' : bars <= 1 ? ' · Critical' : ''))
      assert.equal(result.charging, status === 3)
      assert.equal(result.critical, status === 1 && bars <= 1)
    }
  }
})

test('CART-06 start offline in any mode and require the desktop for one Internet decision', () => {
  const menu = build('windows-arm64')
  const action = 'connectOnce-4', offline = 'startOffline-4'
  menu.show('gameAccess', { gameID: game.id, action, offline })
  assert.equal(menu.layer.focus, 'back')
  assert.match(menu.view().panel.text, /saves/)
  assert.equal(menu.action('log'), undefined)
  assert.equal(menu.action('click-connectOnce-1'), undefined)
  assert.equal(menu.action('click-' + action, true), undefined)
  assert.deepEqual(menu.action('click-' + offline, true), { type: 'gameAccess', key: offline })
  menu.displayMode(true, false)
  assert.equal(menu.action('click-' + action), undefined)
  menu.displayMode(false, false)
  assert.deepEqual(menu.action('click-' + action), { type: 'gameAccess', key: action })
})

test('CART-06 dismiss the Internet prompt on focus loss or removal of the requested game', async () => {
  const { GameAccess } = require('../src/console/game-access.cjs')
  for (const withdrawn of ['active', 'changing', 'source']) {
    const menu = build()
    const host = { active: true, menu, present() {}, play() { assert.fail('Stale game choice') } }
    const access = new GameAccess(host)
    access.ask({ metadata: game })
    const key = menu.layer.action
    if (withdrawn === 'active') host.active = false
    if (withdrawn === 'changing') host.transitioning = true
    if (withdrawn === 'source') menu.home.games = [{ ...game }]
    menu.point(key)
    await access.choose(key)
    assert.ok(!menu.layer)
    await access.choose(key)
  }
})

test('HOME-02 an empty shelf has one Add Game button and no hidden play or details selection', () => {
  const home = { games: [], profiles: [], media: new Map(), shops: [] }
  const menu = new ConsoleMenu(home, { values: {}, write() {} }, 'linux-x64')
  assert.equal(menu.focus, 'add')
  assert.deepEqual(menu.cards, ['add'])
  assert.equal(menu.view().game, null)
  assert.equal(menu.view().status, null)
  assert.equal(go(menu, 'right', 'details', 'gameDetails', 'log', 'click-game', 'back'), undefined)
  assert.ok(!menu.layer && !menu.contextGame)
  go(menu, 'select')
  assert.equal(menu.layer.key, 'add')
  go(menu, 'back', 'down', 'down', 'select')
  assert.equal(menu.layer.key, 'library')
  assert.deepEqual(menu.items.map(row => row.key), ['add', 'refresh'])
  go(menu, 'down')
  assert.equal(menu.layer.focus, 'refresh')
  go(menu, 'right')
  assert.equal(menu.layer.focus, 'add')
  go(menu, 'down', 'previous')
  assert.equal(menu.layer.focus, 'add')
  go(menu, 'select')
  assert.equal(menu.layer.key, 'add')
  go(menu, 'home')
  assert.equal(menu.focus, 'add')
  menu.action('select', true)
  assert.equal(menu.layer.key, 'shop')
})

test('HOME-10 keep the edition notice on startup and recover after removing the last game', () => {
  const home = { games: [], profiles: [], media: new Map(), shops: [] }
  const menu = new ConsoleMenu(home, { values: {}, write() {} }, 'macos-arm64')
  assert.equal(menu.view().panel.key, 'welcome')
  home.games.push(game)
  menu.startShelf()
  assert.equal(menu.layer.key, 'welcome')
  assert.equal(go(menu, 'select', 'select'), 'play')
  home.games = []
  menu.realign(game.id)
  assert.equal(menu.view().game, null)
  assert.equal(menu.focus, 'add')
  home.games = [game]
  menu.shelf(game.id)
  assert.equal(menu.contextGame, game)
  assert.equal(menu.view().game.entryHash, undefined)
  assert.equal(menu.focus, 'game')
})
