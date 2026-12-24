'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { History, dateKey, calendar, summary, duration, recordDay, shift } = require('../src/console/history.cjs')

const game = { id: 'example.flight', title: 'Flight 2', updated: '2025-04-02', version: '2', entryHash: 'v2', maxPlayers: 2 }
const other = { id: 'example.train', title: 'Flight 10', updated: '', version: '1', maxPlayers: 4 }

function clock() {
  let elapsed = 0
  let wall = new Date(2026, 11, 31, 23, 59, 55).getTime()
  const history = new History({ values: {}, write() {} }, { now: () => elapsed, wall: () => wall })
  return {
    history,
    advance(ms, real = ms) {
      elapsed += ms
      wall += real
    }
  }
}

test('STAT-01 only active time counts once, with a monotonic clock', () => {
  const { history, advance } = clock()
  advance(1000)
  history.start(game)
  advance(1000)
  history.checkpoint()
  history.checkpoint()
  advance(3000)
  history.pause()
  advance(120000)
  history.pause()
  history.start(game)
  advance(4000, 60000)
  history.pause()
  assert.deepEqual(history.timeline(game.id), { '2026-12-31': 4000, '2027-01-01': 4000 })
  assert.deepEqual(summary(history.entry(game)), { total: 8000, first: '2026-12-31', last: '2027-01-01',
    activeDays: 2, peak: '2027-01-01', peakTime: 4000 })
})

test('STAT-01 modal sheets skip checkpoints and cannot restart a session interrupted by sleep', () => {
  const { history, advance } = clock()
  history.start(game)
  const original = history.entry(game).lastPlayed
  advance(1500)
  history.sheet(true)
  advance(5000)
  history.sheet(true)
  history.checkpoint()
  assert.equal(summary(history.entry(game)).total, 1500)
  history.sheet(false)
  advance(400)
  history.sheet(false)
  advance(600)
  history.sheet(true)
  advance(20000)
  history.pause()
  history.sheet(false)
  advance(20000)
  history.checkpoint()
  assert.equal(history.playing, null)
  assert.equal(history.entry(game).lastPlayed, original)
  assert.deepEqual(history.timeline(game.id), { '2026-12-31': 1500, '2027-01-01': 1000 })
})

test('STAT-02 local day boundaries stay fixed after a zone or title change', () => {
  const before = process.env.TZ
  try {
    process.env.TZ = 'America/Chicago'
    const entry = { days: {} }
    const end = new Date(2026, 2, 9, 0, 0, 5).getTime()
    const start = new Date(2026, 2, 7, 23, 59, 55).getTime()
    recordDay(entry, end - start, end)
    assert.equal(entry.days['2026-03-08'], 23 * 3600000)
    process.env.TZ = 'Asia/Tokyo'
    assert.deepEqual(summary(entry, '2026-03'), { activeDays: 3, total: 23 * 3600000 + 10000,
      first: '2026-03-07', last: '2026-03-09', peak: '2026-03-08', peakTime: 23 * 3600000 })
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
  const { history, advance } = clock()
  history.start(game)
  advance(12000)
  history.start({ ...game, title: 'New name' })
  advance(100)
  history.pause()
  assert.equal(history.entry(game).title, 'New name')
  assert.deepEqual(history.timeline(), { '2026-12-31': 5000, '2027-01-01': 7100 })
})

test('STAT-03 calendar respects week starts, leap days and adjacent months', () => {
  assert.equal(calendar('2026-12-23', 1).length, 42)
  assert.equal(calendar('2026-12-23', 1)[0], '2026-11-30')
  assert.equal(calendar('2026-12-23', 0)[0], '2026-11-29')
  assert.equal(shift('2024-03-31', 0, -1), '2024-02-29')
  assert.equal(shift('2024-02-29', 1), '2024-03-01')
  assert.equal(shift('2024-02-29', 0, 12), '2025-02-28')
  assert.equal(dateKey(new Date(2026, 0, 2, 12)), '2026-01-02')
  assert.deepEqual([0, 1, 30000, 77000, 3600000, 3660000].map(ms => duration(ms)),
    ['0m', '1s', '30s', '1m', '1h', '1h 1m'])
  assert.equal(duration(12, true), '<1m')
})

test('CART-08 unread status is independent of history and uses the running revision', () => {
  const { history, advance } = clock()
  assert.deepEqual(history.status(game), { unplayed: true, unread: false })
  history.markUnread(game)
  assert.deepEqual(history.status(game), { unplayed: true, unread: true })
  history.start(game)
  advance(100)
  history.pause()
  assert.deepEqual(history.status(game), { unplayed: false, unread: false })
  for (const change of [{ version: '3' }, { updated: '2026-12-31' }, { entryHash: 'new' }]) {
    const update = { ...game, ...change }
    assert.ok(history.status(update).unread)
    history.start(game)
    history.pause()
    assert.ok(history.status(update).unread)
  }
  history.markUnread(game)
  assert.equal(summary(history.entry(game)).total, 100)
})

test('HOME-09 eight stable library orders preserve the shelf on ties', () => {
  const { history, advance } = clock()
  const extra = { ...other, id: 'example.extra', title: 'Beta' }
  const shelf = [other, extra, game]
  history.start(game)
  advance(6000)
  history.start(other)
  advance(500)
  history.pause()
  assert.deepEqual(history.ordered(shelf, 0), shelf)
  assert.deepEqual(history.ordered(shelf, 1), [extra, game, other])
  assert.deepEqual(history.ordered(shelf, 2), [game, other, extra])
  assert.deepEqual(history.ordered(shelf, 3), [other, game, extra])
  for (const index of [4, 5, 6]) assert.deepEqual(history.ordered(shelf, index), [game, other, extra])
  assert.deepEqual(history.ordered(shelf, 7), [other, extra, game])
  assert.deepEqual(shelf, [other, extra, game])
  assert.deepEqual(history.timeline(other.id), { '2027-01-01': 500 })
  assert.deepEqual(history.timeline(extra.id), {})
})
