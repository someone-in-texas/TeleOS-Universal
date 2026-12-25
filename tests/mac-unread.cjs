'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readers } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { readGame } = require('../src/packages/cartridge.cjs')
const { History } = require('../src/console/history.cjs')

const limit = 2 * 1024 ** 2
const revisions = [
  ['', '', 'a', 1], ['1', '', 'a', 1], ['1', '2024-02-28', 'a', 1],
  ['1', '2024-02-29', 'a', 1], ['1', '2024-02-29', 'b', 1], ['2', '2024-02-29', 'b', 1],
  ['2', '2024-03-01', 'a', limit], ['2', '2024-03-01', 'b', limit],
  ['2', '2024-03-01', 'a', limit + 1], ['2', '2024-03-01', 'b', limit + 1]
]
const played = [null, [2024, 2, 27, 12, 0], [2024, 2, 28, 23, 59],
  [2024, 2, 29, 0, 1], [2024, 2, 29, 23, 59], [2024, 3, 1, 0, 1], [2024, 3, 2, 12, 0]]

function files([version, updated, character, size]) {
  const xml = '<cartridge schema="1" id="example.beacon"><title>Beacon</title><runtime type="web"/>' +
    (version ? '<version>' + version + '</version>' : '') +
    (updated ? '<updated>' + updated + '</updated>' : '') + '</cartridge>'
  return new Map([['cartridge.xml', Buffer.from(xml)], ['index.html', Buffer.alloc(size, character)]])
}

function reference({ home, env, compile }) {
  const exe = compile(fs.readFileSync(path.join(__dirname, 'UnreadCheck.swift')))
  const manifests = revisions.map((revision, i) => {
    const folder = path.join(home, 'version-' + i)
    fs.mkdirSync(folder)
    for (const [name, data] of files(revision)) fs.writeFileSync(path.join(folder, name), data)
    return path.join(folder, 'cartridge.xml')
  })
  const result = spawnFixtureSync(exe, [], {
    env, cwd: home, input: JSON.stringify({ manifests, played }),
    encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit']
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
  return JSON.parse(result.stdout)
}

function universal() {
  const games = revisions.map(revision => readGame(files(revision)).info)
  const decisions = []
  for (const parts of played) {
    const lastPlayed = parts && new Date(parts[0], parts[1] - 1, ...parts.slice(2)).getTime()
    for (const first of games) {
      for (const next of games) {
        const values = { records: { [first.id]: { title: first.title, days: {}, lastPlayed } } }
        const history = new History({ values, write() {} }, { now: () => 0, wall: () => 1 })
        function unread(game) {
          history.rememberRevisions([game])
          return history.status(game).unread
        }
        const row = [unread(first), unread(first), unread(next), unread(first)]
        history.markUnread(first)
        row.push(unread(first), unread(next))
        history.start(first)
        row.push(unread(first), unread(next))
        history.markUnread(next)
        row.push(unread(first))
        history.start(next)
        row.push(unread(next), unread(first))
        decisions.push(row)
      }
    }
  }
  return { decisions }
}

function check(live = false) {
  const actual = universal()
  checkResults('unread', { revisions, played }, actual, live ? readers(reference) : undefined)
  return { revisions: revisions.length, rows: actual.decisions.length, comparisons: actual.decisions.flat().length }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check()
