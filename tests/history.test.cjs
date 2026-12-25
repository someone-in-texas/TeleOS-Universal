'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { History, dateKey, calendar, summary, duration, spokenDuration, recordDay, validDay, shift } = require('../src/console/history.cjs')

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

test('STAT-02 preserve a skipped local date and split both sides of a 25-hour day', () => {
  const before = process.env.TZ
  try {
    process.env.TZ = 'America/Chicago'
    const entry = { title: 'Changes', days: { '2011-12-30': 3000 } }
    const start = new Date(2026, 9, 31, 23, 59, 59).getTime()
    const end = new Date(2026, 10, 2, 0, 0, 1).getTime()
    recordDay(entry, end - start, end)
    assert.equal(entry.days['2026-11-01'], 25 * 3600000)
    assert.equal(entry.days['2026-11-02'], 1000)
    process.env.TZ = 'Pacific/Apia'
    const history = new History({ values: { records: { changes: entry } } })
    assert.equal(history.timeline()['2011-12-30'], 3000)
    assert.equal(shift('2011-12-29', 1), '2011-12-30')
    assert.equal(new Set(calendar('2011-12-30', 0)).size, 42)
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('STAT-02 rank by time then ID, with shelf and archived filters in a separate stable order', () => {
  const records = {
    'example.train': { title: 'Earlier', days: { '2026-09-03': 5000 } },
    'example.old': { title: 'Archived', days: { '2026-09-01': 3000, '2026-09-03': 2000 } },
    'example.flight': { title: 'Flight 1', days: { '2026-09-03': 4000, '2026-08-05': 3000 } },
    'example.archived': { title: 'One more', days: { '2026-09-01': 3200 } },
    'example.new': { title: 'Unplayed', days: {} }
  }
  const history = new History({ values: { records } })
  const shelf = [other, game]
  assert.deepEqual(history.filters(shelf).map(g => g.title), [other.title, game.title, 'One more', 'Archived'])
  assert.deepEqual(history.ranking(shelf, '2026-09').map(g => [g.title, g.index, g.total]),
    [['Archived', 3, 5000], [other.title, 0, 5000], [game.title, 1, 4000], ['One more', 2, 3200]])
  assert.deepEqual(history.ranking(shelf, '').map(g => g.title), [game.title, 'Archived', other.title, 'One more'])
  assert.deepEqual(history.ranking(shelf, '2026-09-03', 'example.old').map(g => g.total), [2000])
  assert.equal(history.entry(game).title, 'Flight 1')
})

test('STAT-03 calendar respects week starts, leap days and adjacent months', () => {
  assert.equal(calendar('2026-12-23', 1).length, 42)
  assert.equal(calendar('2026-12-23', 1)[0], '2026-11-30')
  assert.equal(calendar('2026-12-23', 0)[0], '2026-11-29')
  assert.equal(shift('2024-03-31', 0, -1), '2024-02-29')
  assert.equal(shift('2024-02-29', 1), '2024-03-01')
  assert.equal(shift('2024-02-29', 0, 12), '2025-02-28')
  assert.equal(shift('0100-01-31', 0, -1), '0099-12-31')
  assert.ok(validDay('0001-01-01') && validDay('9999-12-31'))
  for (const key of ['0000-05-31', '2026-02-29', '10000-02-01']) assert.ok(!validDay(key))
  assert.equal(dateKey(new Date(2026, 0, 2, 12)), '2026-01-02')
  assert.deepEqual([0, 1, 30000, 77000, 3600000, 3660000].map(ms => duration(ms)),
    ['0m', '1s', '30s', '1m', '1h', '1h 1m'])
  assert.equal(duration(12, true), '<1m')
})

test('STAT-03 announce the same play time in full units', () => {
  assert.deepEqual([0, 1, 30000, 77000, 3600000, 3660000, 7320000].map(ms => spokenDuration(ms)),
    ['No play time', '1 second', '30 seconds', '1 minute', '1 hour', '1 hour 1 minute', '2 hours 2 minutes'])
  assert.equal(spokenDuration(20000, true), 'Less than a minute')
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

test('CART-08 baseline compares local calendar days without awarding a play or changing a manual badge', () => {
  const day = new Date(2024, 1, 29, 0, 1).getTime()
  const records = {}
  const titles = [game, other, ...['later', 'never', 'manual', 'totals'].map(id => ({ ...game, id: 'example.' + id }))]
    .map(title => ({ ...title, updated: '2024-02-29' }))
  const [same, prior, later, never, manual, totals] = titles
  prior.updated = '2024-02-28'
  later.updated = '2024-03-01'
  for (const title of [same, prior, later, manual]) records[title.id] = { title: title.title, days: {}, lastPlayed: day }
  records[prior.id].revision = null
  records[manual.id].unread = true
  records[totals.id] = { title: totals.title, days: { '2024-02-27': 1500 } }
  const before = structuredClone(records)
  let saves = 0
  const storage = { values: { records }, write() { saves++ } }
  const history = new History(storage)
  assert.deepEqual(titles.map(title => history.status(title).unread), [false, false, true, false, true, false])
  assert.deepEqual(records, before)
  history.rememberRevisions(titles)
  history.rememberRevisions(titles)
  assert.equal(saves, 1)
  const expected = structuredClone(before)
  for (const title of [same, prior]) {
    assert.equal(typeof records[title.id].revision, 'string')
    expected[title.id].revision = records[title.id].revision
  }
  assert.deepEqual(records, expected)
  const reopened = new History(storage)
  assert.equal(reopened.status({ ...same, entryHash: 'patched' }).unread, true)
  assert.equal(reopened.status({ ...prior, version: '2' }).unread, true)
  assert.equal(reopened.status(later).unread, true)
  assert.equal(reopened.status(manual).unread, true)
  assert.equal(reopened.playing, null)
})

test('CART-08 a refused baseline write restores missing and null revision fields together', () => {
  const records = {}
  for (const title of [game, other]) records[title.id] = {
    title: title.title, days: {}, lastPlayed: new Date(2026, 4, 1).getTime()
  }
  records[game.id].revision = null
  const before = structuredClone(records)
  const history = new History({ values: { records }, write() { throw new Error('External change') } })
  assert.throws(() => history.rememberRevisions([game, other]), /External change/)
  assert.deepEqual(records, before)
})

test('CART-08 a failed unread mark cannot surface at the next play checkpoint', () => {
  const { history, advance } = clock()
  history.start(game)
  const running = history.playing.item
  const write = history.storage.write
  const refuse = () => { throw new Error('Write refused') }
  history.storage.write = refuse
  for (const item of [other, game]) {
    const before = structuredClone(history.records)
    assert.throws(() => history.markUnread(item), /Write refused/)
    assert.deepEqual(history.records, before)
  }
  delete running.unread
  assert.throws(() => history.markUnread(game), /Write refused/)
  assert.equal(Object.hasOwn(running, 'unread'), false)
  history.storage.write = write
  history.markUnread(game)
  history.storage.write = refuse
  assert.throws(() => history.markUnread(game), /Write refused/)
  history.storage.write = write
  advance(50)
  history.checkpoint()
  assert.equal(history.records[game.id], running)
  assert.equal(summary(running).total, 50)
  assert.equal(running.unread, true)
  assert.equal(Object.hasOwn(history.records, other.id), false)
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
