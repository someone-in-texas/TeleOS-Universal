'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { controlsAvailable, enabled, recent } = require('../src/console/commands.cjs')

const alpha = { title: 'Alpha', id: 'example.alpha', entryHash: 'private', minPlayers: 1, maxPlayers: 2,
  cover: 'alpha.png', hasLog: true, updated: '2026-02-08' }
const beta = { title: 'Beta', id: 'example.beta', cover: 'beta.png', minPlayers: 1, maxPlayers: 1 }
const gamma = { title: 'Gamma', id: 'example.gamma', minPlayers: 1, maxPlayers: 4 }
function build() {
  const data = { game: beta, games: [gamma, alpha, beta], profiles: [], shops: [], media: new Map() }
  const records = { [beta.id]: { title: 'Beta', lastPlayed: 30, days: { '2026-02-01': 32000 },
    revision: null, unread: false } }
  return new ConsoleMenu(data, { values: { records }, write() {} }, 'windows-arm64')
}
function press(menu, ...keys) {
  return keys.map(key => menu.action(key)).at(-1)
}

test('HOME-06 wheel input returns to the selected cover, clamps both ends and respects overlays', () => {
  const menu = build()
  press(menu, 'down', 'down', 'wheelPrevious')
  assert.equal(menu.focus, 'game')
  press(menu, 'down', 'wheelNext')
  assert.equal(menu.home.game, alpha)
  press(menu, 'wheelNext', 'wheelNext', 'wheelNext')
  assert.equal(menu.focus, 'add')
  press(menu, 'wheelPrevious', 'details', 'wheelPrevious')
  assert.equal(menu.layer.key, 'details')
  assert.equal(menu.home.game, beta)
  press(menu, 'back')
  menu.action('wheelPrevious', true)
  assert.equal(menu.focus, 'game-2')
})

test('HOME-01, HOME-02, HOME-05 stable unplayed group, per-title badges, indexed details and Add at the end', () => {
  const menu = build()
  assert.deepEqual(menu.games, [gamma, alpha, beta])
  assert.equal(menu.home.game, gamma)
  menu.history.markUnread(alpha)
  menu.suspended = true
  press(menu, 'right', 'right', 'right', 'right')
  assert.equal(menu.focus, 'add')
  assert.equal(menu.contextGame, undefined)
  assert.equal(menu.action('back'), 'resume')
  press(menu, 'gameDetails-9')
  assert.equal(menu.layer, undefined)
  press(menu, 'gameDetails-1')
  assert.equal(menu.view().panel.title, 'Alpha')
  assert.equal(menu.view().panel.rows[0].label, 'Play Game')
  assert.ok(!menu.items.some(row => row.key === 'close'))
  assert.equal(menu.action('log'), 'log')
  const { cards } = menu.view()
  assert.deepEqual(cards.map(item => item.suspended), [true, false, false])
  assert.deepEqual(cards.map(item => item.unplayed), [true, true, false])
  assert.deepEqual(cards.map(item => item.unread), [false, true, false])
  assert.equal(JSON.stringify(menu.view()).includes('private'), false)
  assert.equal(press(menu, 'back', 'home'), 'resume')
  press(menu, 'gameDetails')
  assert.equal(menu.view().panel.rows[0].label, 'Resume Game')
  assert.equal(menu.view().panel.rows[1].key, 'close')
  press(menu, 'back', 'hover-game-1', 'close')
  assert.equal(menu.view().panel.title, 'Close Gamma?')
})

test('HOME-09, HOME-10 All Games sorts within the panel and keeps the right parent row for logs and records', () => {
  const menu = build()
  const host = { menu, ready: true, active: true }
  press(menu, 'library', 'down')
  assert.equal(menu.contextGame, alpha)
  assert.equal(enabled(host, 'log'), true)
  assert.equal(menu.view().panel.order, 'Home order')
  assert.equal(menu.view().panel.rows[1].value, '1–2 players')
  assert.equal(menu.view().panel.rows[1].cover, alpha.cover)
  press(menu, 'up', 'up')
  assert.equal(menu.layer.focus, 'libraryGame')
  press(menu, 'down')
  press(menu, 'select', 'click-gameStats')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.view().panel.rows[0].value, 'No history')
  assert.equal(menu.view().panel.record.days, '0')
  press(menu, 'click-gameCalendar')
  assert.equal(menu.layer.key, 'gameStats')
  menu.history.records[alpha.id] = { ...menu.history.entry(alpha), days: { '2026-02-20': 5000, '2026-02-21': 5000 } }
  const record = menu.view().panel.record
  assert.equal(record.peak, record.last + '  ·  5s')
  assert.equal(record.days, '2')
  assert.equal(record.total, '10s')
  press(menu, 'click-gameCalendar')
  assert.equal(menu.view().panel.detail, 'Alpha')
  assert.equal(menu.layer.cursor, '2026-02-21')
  assert.equal(menu.view().panel.calendar.period, 'Day')
  assert.equal(menu.home.game, gamma)
  press(menu, 'back', 'back', 'back')
  assert.equal(menu.layer.focus, 'libraryGame-1')
  press(menu, 'next')
  assert.equal(menu.order, 1)
  assert.equal(menu.layer.focus, 'libraryGame')
  assert.equal(menu.contextGame, alpha)
  assert.deepEqual(menu.libraryGames, [alpha, beta, gamma])
  press(menu, 'right')
  assert.equal(menu.contextGame, beta)
  assert.equal(enabled(host, 'log'), false)
  assert.equal(menu.action('log'), undefined)
  press(menu, 'select')
  assert.ok(menu.view().panel.rows.find(row => row.key === 'log').disabled)
  press(menu, 'back', 'right', 'right')
  assert.equal(menu.view().panel.rows[0].value, '32s')
  press(menu, 'right', 'right')
  assert.equal(menu.view().panel.rows[0].value, alpha.updated)
  assert.equal(menu.view().panel.rows[1].value, 'Undated')
  press(menu, 'right')
  assert.deepEqual(menu.libraryGames, [gamma, alpha, beta])
  assert.deepEqual(menu.games, [gamma, alpha, beta])
  press(menu, 'click-libraryGame-2', 'click-go')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.home.game, beta)
  assert.equal(menu.card, 'game-2')
})

test('HOME-12 canceling a library switch returns to the original Home selection and keeps the game paused', () => {
  const menu = build()
  const host = { menu, ready: true, active: true }
  menu.suspended = true
  press(menu, 'library', 'down', 'select')
  menu.show('confirmSwitch', { gameID: alpha.id })
  assert.equal(controlsAvailable(host), false)
  assert.equal(menu.view().panel.title, 'Close Gamma to play Alpha?')
  assert.equal(menu.view().panel.focus, 'back')
  assert.equal(menu.action('select', true), undefined)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'game')
  assert.equal(menu.contextGame, gamma)
  assert.equal(menu.pausedGame, gamma)
  assert.equal(menu.action('click-confirmSwitch'), undefined)
  press(menu, 'right', 'details')
  assert.equal(menu.contextGame, alpha)
  menu.show('confirmSwitch', { gameID: alpha.id })
  press(menu, 'back')
  assert.equal(menu.layer, undefined)
  assert.equal(menu.contextGame, alpha)
  assert.equal(menu.pausedGame, gamma)
  menu.show('confirmSwitch', { gameID: alpha.id })
  assert.equal(press(menu, 'down', 'select'), 'switch')
})

test('HOME-09 preserve discovery order for ties and restore the selected title after play', () => {
  const menu = build()
  menu.history.clock = { now: () => 0, wall: () => 42 }
  menu.history.start(gamma)
  menu.shelf(gamma.id)
  assert.deepEqual(menu.games, [alpha, gamma, beta])
  assert.equal(menu.focus, 'game-1')
  assert.deepEqual(recent(menu), [gamma, beta, alpha])
  menu.history.start(alpha)
  menu.shelf(alpha.id)
  assert.equal(menu.focus, 'game-1')
  assert.equal(menu.home.game, alpha)
  assert.deepEqual(menu.games, [gamma, alpha, beta])
  menu.history.records[alpha.id].lastPlayed = null
  menu.history.records[alpha.id].days = { '2026-01-03': 12 }
  menu.history.records[gamma.id].lastPlayed = null
  assert.deepEqual(recent(menu), [alpha, beta, gamma])
  assert.deepEqual(menu.home.games, [gamma, alpha, beta])
})

test('HOME-09, HOME-10 keep library issues, unread updates and actions attached to the selected game', () => {
  const menu = build()
  menu.home.gameIssues = ['A folder is missing.', 'Another issue.']
  menu.history.markUnread(alpha)
  press(menu, 'library', 'down')
  const library = menu.view().panel
  assert.equal(library.issue, menu.home.gameIssues[0])
  assert.deepEqual(library.rows.slice(0, 3).map(row => row.unread), [false, true, false])
  press(menu, 'select')
  const { heading, rows } = menu.view().panel
  assert.deepEqual(heading, { cover: alpha.cover, unread: true, byline: '1–2 players',
    release: 'Updated 2026-02-08', last: undefined })
  assert.equal(rows[1].detail, 'Select the cover on Home')
  assert.equal(rows[2].label, 'Developer Log')
  assert.equal(rows[2].disabled, false)
  menu.home.games = menu.home.games.filter(game => game.id !== alpha.id)
  assert.deepEqual(menu.view().panel.rows.map(row => row.key), ['back'])
  assert.equal(press(menu, 'click-play'), undefined)
  assert.equal(press(menu, 'click-log'), undefined)
  assert.equal(press(menu, 'click-back'), undefined)
  assert.equal(menu.layer.key, 'library')
})

test('HOME-10 game actions retain the paused title and show an unavailable log without enabling it', () => {
  const menu = build()
  menu.suspended = true
  press(menu, 'library', 'select')
  const { title, rows } = menu.view().panel
  assert.equal(title, gamma.title)
  assert.deepEqual(rows.map(row => [row.label, row.value]), [
    ['Play', 'Resume'], ['Go To', ''], ['Developer Log', 'No log'], ['Play Stats', ''], ['Save Data', '']
  ])
  assert.equal(rows[2].disabled, true)
  assert.equal(press(menu, 'click-log'), undefined)
  assert.equal(press(menu, 'select'), 'play')
})

test('HOME-09 show a local play time or a civil day without inventing a time for older history', () => {
  const menu = build()
  press(menu, 'library', 'down', 'select')
  const day = '2025-04-06'
  const record = { ...menu.history.entry(alpha), days: { [day]: 1000 } }
  menu.history.records[alpha.id] = record
  const fields = { calendar: 'gregory', dateStyle: 'medium' }
  const date = new Intl.DateTimeFormat(undefined, { ...fields, timeZone: 'UTC' })
  assert.equal(menu.view().panel.heading.last, date.format(new Date(day + 'T00:00:00Z')))
  record.lastPlayed = new Date(2025, 3, 6, 23, 45).getTime()
  const local = new Intl.DateTimeFormat(undefined, { ...fields, timeStyle: 'short' })
  assert.equal(menu.view().panel.heading.last, local.format(record.lastPlayed))
})

test('HOME-09 local play timestamps follow a zone change while recorded days keep their label', () => {
  const old = process.env.TZ
  const menu = build()
  press(menu, 'library', 'down', 'select')
  const day = '2025-04-06'
  const timestamp = Date.parse(day + 'T21:30:00Z')
  const record = { ...menu.history.entry(alpha), days: { [day]: 1000 } }
  menu.history.records[alpha.id] = record
  try {
    for (const zone of ['UTC', 'Asia/Kathmandu', 'America/Chicago']) {
      process.env.TZ = zone
      const fields = { calendar: 'gregory', dateStyle: 'medium' }
      record.lastPlayed = timestamp
      const local = new Intl.DateTimeFormat(undefined, { ...fields, timeStyle: 'short' })
      assert.equal(menu.view().panel.heading.last, local.format(timestamp))
      record.lastPlayed = null
      const label = new Intl.DateTimeFormat(undefined, { ...fields, timeZone: 'UTC' })
      assert.equal(menu.view().panel.heading.last, label.format(timestamp))
    }
  } finally {
    if (old === undefined) delete process.env.TZ
    else process.env.TZ = old
  }
})
