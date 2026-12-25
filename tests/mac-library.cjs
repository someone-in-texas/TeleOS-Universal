'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { compare } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { GameSearch } = require('../src/runtime/game-search.cjs')
const { candidates } = require('../src/packages/project.cjs')
const { readGame } = require('../src/packages/cartridge.cjs')
const { History } = require('../src/console/history.cjs')

// Keep the file bytes and insertion order identical for both readers.
const limit = 2 * 1024 ** 2
const layouts = [
  [],
  [['Nested', 'ignored'], ['.', 'direct']],
  [['Nested', 'ignored'], ['.', 'broken', 0]],
  [['.Hidden', 'hidden'], ['MyShops', 'reserved'], ['Deep/Child', 'nested'], ['Visible', 'only']],
  [['C', 'shared'], ['A', 'shared', 0], ['B', 'shared'], ['D', 'after']],
  [['Large', 'large', limit + 1], ['Boundary', 'boundary', limit], ['Below', 'below', limit - 1]],
  [['z', 'd'], ['Gamma 2', 'b'], ['Gamma 10', 'c'], ['A', 'z'], ['é', 'e'], ['ゲーム', 'a'], ['🎮', 'f']]
]
const visits = [{}, { c: 1, z: 3, b: 3, d: 2, f: 5 }, { after: 200, direct: 100, shared: 100 }]
for (let n = 0; n < 32; n++) {
  const played = {}
  for (const [index, id] of ['a', 'b', 'c', 'd', 'e'].entries()) {
    if (n & (1 << index)) played[id] = 100 + index % 3
  }
  visits.push(played)
}

function create(root, entries) {
  fs.mkdirSync(root)
  for (const [index, [name, id, size = 12]] of entries.entries()) {
    const folder = path.join(root, name)
    fs.mkdirSync(folder, { recursive: true })
    const xml = '<cartridge schema="1" id="' + id + '"><title>Sample ' + index +
      '</title><runtime type="web"/></cartridge>'
    fs.writeFileSync(path.join(folder, 'cartridge.xml'), xml, { flag: 'wx' })
    if (size) fs.writeFileSync(path.join(folder, 'index.html'), Buffer.alloc(size, 65 + index), { flag: 'wx' })
  }
  return root
}

function inspect(root, results) {
  const search = new GameSearch(root)
  const folders = candidates(root)
  const games = []
  let issues = 0
  for (const folder of folders) {
    let item
    try { item = search.inspect(folder) } catch { issues++; continue }
    const files = new Map(['cartridge.xml', 'index.html'].map(name =>
      [name, fs.readFileSync(path.join(folder, name))]))
    const { info } = readGame(files)
    assert.equal(item.id, info.id)
    games.push(info)
  }
  results.scans.push({ found: folders.map(folder => path.basename(folder).normalize()), issues,
    games: games.map(game => [game.id, game.title, game.entryHash ? Buffer.from(game.entryHash, 'hex').toString('base64') : '']) })
  for (const visit of visits) {
    const history = new History({ values: {} })
    for (const [id, lastPlayed] of Object.entries(visit)) history.records[id] = { lastPlayed }
    results.shelves.push(history.shelf(games).map(game => game.id))
  }
}

function check(live) {
  const home = fs.mkdtempSync(path.join(scratch().temp, 'discover-'))
  try {
    const roots = layouts.map((entries, index) => create(path.join(home, 'Library ' + index), entries))
    const results = { scans: [], shelves: [] }
    for (const root of roots) inspect(root, results)
    assert.deepEqual(results.scans[4].games.map(game => game[1]), ['Sample 2', 'Sample 3'])
    assert.deepEqual(results.scans[5].games.map(game => !!game[2]), [true, true, false])
    checkResults('library', { layouts, visits }, results, live ? compare('Library', { roots, visits }) : undefined)
    return { scans: roots.length, shelves: results.shelves.length }
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
}

if (require.main === module) console.log(JSON.stringify(check(true)))
module.exports = () => check(false)
