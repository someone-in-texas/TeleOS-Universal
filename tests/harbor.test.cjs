'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../player/harbor/circuit.js')

// Solve from the visible openings without reading the creator's walk.
// Each coordinate may be visited once. A solution has to enter on the
// west and leave from the middle row on the east.
function solve(tiles, cell = 5, incoming = 8, used = new Set()) {
  if (used.has(cell) || cell < 0 || cell >= 15) return
  const visits = new Set([...used, cell])
  let mask = tiles[cell]
  for (let turns = 0; turns < 4; turns++) {
    if (mask & incoming) {
      const moves = Array(turns).fill(cell)
      const other = mask ^ incoming
      if (cell === 9 && other === 2) return moves
      if (!(other === 2 && cell % 5 === 4) && !(other === 8 && cell % 5 === 0)) {
        const next = cell + { 1: -5, 2: 1, 4: 5, 8: -1 }[other]
        const rest = solve(tiles, next, { 1: 4, 2: 8, 4: 1, 8: 2 }[other], visits)
        if (rest) return moves.concat(rest)
      }
    }
    mask = mask === 0 ? 0 : mask * 2 % 15
  }
}

test('AGENT-02 every starter board is unsolved, solvable by turning pieces and safe to reset', () => {
  assert.equal(game.levels, 3)
  for (let i = 0; i < game.levels; i++) {
    const board = game.puzzle(i)
    const tiles = board.tiles.slice()
    assert.equal(tiles.length, 15)
    assert.ok(Number.isInteger(board.start) && board.start >= 0 && board.start < 15)
    assert.equal(game.trace(tiles).won, false)
    assert.ok(tiles.every(mask => [3, 5, 6, 9, 10, 12].includes(mask)))
    const path = solve(tiles)
    assert.ok(path?.length >= 2 && path.length <= 45)
    for (const cell of path) tiles[cell] = game.turn(tiles[cell])
    const solved = game.trace(tiles)
    assert.ok(solved.won && solved.lit.has(5) && solved.lit.has(9))
    assert.deepEqual(game.puzzle(i), board)
    assert.notDeepEqual(board.tiles, tiles)
  }
})

test('AGENT-02 cursor boundaries, inverse rotation and false exits at a row edge', () => {
  for (let i = 0; i < 15; i++) {
    assert.equal(game.neighbor(i, 1), i < 5 ? undefined : i - 5)
    assert.equal(game.neighbor(i, 2), i % 5 === 4 ? undefined : i + 1)
    assert.equal(game.neighbor(i, 4), i >= 10 ? undefined : i + 5)
    assert.equal(game.neighbor(i, 8), i % 5 === 0 ? undefined : i - 1)
  }
  for (const mask of [3, 5, 6, 9, 10, 12]) assert.equal(game.turn(game.turn(mask), 3), mask)
  const simple = Array(15).fill(10)
  assert.ok(game.trace(simple).won)
  simple[5] = 9
  simple[0] = 12
  assert.deepEqual(game.trace(simple), { won: false, lit: new Set([5, 0]) })
})
