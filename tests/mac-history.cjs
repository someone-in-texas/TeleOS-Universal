'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { readers } = require('./mac-readers.cjs')
const { readGame } = require('../src/packages/cartridge.cjs')
const { History, summary, calendar, orders, duration } = require('../src/console/history.cjs')

const games = [
  ['train', 'Flight 10', 2, '2024-02-29'], ['cloud', 'Nimbus', 4],
  ['wind', 'Flight 2', 2, '2024-02-29'], ['leaf', 'Nimbus', 4],
  ['dune', 'Daybreak', 1, '2024-10-09'], ['ocean', 'Arcade', 3, '2025-01-01'],
  ['hill', 'Sunrise', 1], ['lake', 'Night', 1]
]

function install(home, manifests) {
  return games.map(([id, title, players, updated]) => {
    const dir = path.join(home, id)
    fs.mkdirSync(dir)
    const xml = '<cartridge schema="1" id="test.' + id + '"><title>' + title + '</title>' +
      '<runtime type="web"/><players max="' + players + '"/>' +
      (updated ? '<updated>' + updated + '</updated>' : '') + '</cartridge>'
    const files = new Map([['cartridge.xml', Buffer.from(xml)], ['index.html', Buffer.from('fixture')]])
    for (const [name, bytes] of files) fs.writeFileSync(path.join(dir, name), bytes)
    manifests.push(path.join(dir, 'cartridge.xml'))
    return readGame(files).info
  })
}

const sessions = []
function play(id, title, zone, start, checkpoints, adjustment = 0) {
  sessions.push({ id: 'test.' + id, title, zone, start: Date.parse(start), checkpoints, adjustment })
}

const hour = 3600000
play('train', 'Train', 'UTC', '2024-02-28T23:59:40Z', [20000, 20000, 40000])
play('cloud', 'Nimbus', 'America/Chicago', '2024-03-10T05:59:59Z', [23 * hour + 2000])
play('cloud', 'Nimbus', 'America/Chicago', '2024-11-03T04:59:59Z', [25 * hour + 2000])
play('removed', 'Old title', 'Asia/Kathmandu', '2024-12-31T18:14:59Z', [500, 1250, 2000])
play('train', 'Flight 10', 'Asia/Tokyo', '2025-01-01T14:59:59Z', [1000, 2000])
play('wind', 'Flight 2', 'UTC', '2025-01-03T00:00:00Z', [21000])
play('leaf', 'Nimbus', 'UTC', '2025-01-03T00:00:00Z', [21000])
play('removed', 'Renamed', 'Europe/Berlin', '2025-03-29T22:59:58Z', [20000, 40000], -hour)
play('dune', 'Daybreak', 'Australia/Lord_Howe', '2025-04-05T12:59:59Z', [24.5 * hour + 2000])

const queries = ['2024-02-28', '2024-02-29', '2024-03-10', '2024-11-03', '2024-12-31',
  '2025-01-01', '2025-01-03', '2025-03-29', '2025-04-06', '2025-05-01'].map(Date.parse)
const durations = [0, 1, 990, 1000, 1999, 59999, 60000, hour - 1, hour, hour + 60000, 240 * hour + 300000]

function universal(games) {
  let elapsed, now
  const history = new History({ values: {}, write() {} }, { now: () => elapsed, wall: () => now })
  const original = process.env.TZ
  try {
    for (const { id, title, start, zone, checkpoints, adjustment } of sessions) {
      process.env.TZ = zone
      elapsed = 0
      now = start
      history.start({ id, title })
      for (const tick of checkpoints) {
        elapsed = tick
        now = start + tick + adjustment
        history.checkpoint()
      }
      history.pause()
    }
    process.env.TZ = 'UTC'
    const shelf = history.shelf(games)
    const data = { records: {}, titles: {}, grids: [], reports: [],
      orders: orders.map((name, index) => [name, ...history.ordered(shelf, index).map(game => game.id)]),
      durations: durations.flatMap(ms => [duration(ms), duration(ms, true)]) }
    for (const [id, record] of Object.entries(history.records)) {
      data.records[id] = summary(record)
      data.titles[id] = record.title
    }
    for (const query of queries) {
      const date = new Date(query).toISOString().slice(0, 10)
      for (let day = 0; day < 7; day++) data.grids.push(calendar(date, day))
      for (const id of [null, ...Object.keys(history.records).sort()]) {
        for (const prefix of [date, date.slice(0, 7), '']) {
          const { activeDays, total } = summary({ days: history.timeline(id) }, prefix)
          const rows = history.ranking(games, prefix, id)
          data.reports.push({ activeDays, total, ranking: rows.map(row => row.id),
            times: Object.fromEntries(rows.map(row => [row.id, row.total])) })
        }
      }
    }
    return data
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
}

readers(({ home, env, compile }) => {
  const manifests = []
  const actual = universal(install(home, manifests))
  const exe = compile(fs.readFileSync(path.join(__dirname, 'HistoryCheck.swift')))
  const result = spawnSync(exe, [], {
    env, cwd: home, input: JSON.stringify({ manifests, sessions, queries, durations }),
    encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit']
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  const expected = JSON.parse(result.stdout)
  for (const name of Object.keys(actual)) assert.deepEqual(actual[name], expected[name], name)
  console.log(JSON.stringify({ sessions: sessions.length, games: games.length, orders: actual.orders.length,
    grids: actual.grids.length, reports: actual.reports.length, durations: actual.durations.length }))
})
