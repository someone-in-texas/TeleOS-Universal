'use strict'

// A tile has two open ends. The four bits turn clockwise from north.
// To add a puzzle, draw a simple walk from the left buoy (5) to the
// lighthouse (9). List one initial quarter-turn count per step.
const Circuit = (() => {
  const levels = [
    { path: [5, 6, 7, 8, 9], turns: [0, 1, 0, 1, 0] },
    { path: [5, 0, 1, 2, 7, 12, 13, 14, 9], turns: [0, 1, 1, 2, 0, 3, 1, 1, 0] },
    { path: [5, 10, 11, 6, 1, 2, 7, 12, 13, 8, 3, 4, 9], turns: [0, 3, 1, 0, 2, 1, 1, 3, 0, 1, 2, 1, 0] }
  ]
  const step = { 1: -5, 2: 1, 4: 5, 8: -1 }
  const opposite = { 1: 4, 2: 8, 4: 1, 8: 2 }
  const side = delta => ({ '-5': 1, 1: 2, 5: 4, '-1': 8 })[delta]

  function turn(mask, count = 1) {
    return ((mask << count) | (mask >> (4 - count))) & 15
  }

  function puzzle(round) {
    const { path, turns } = levels[round]
    const tiles = [6, 10, 12, 3, 12, 5, 6, 9, 3, 10, 3, 9, 5, 3, 9]
    for (let i = 0; i < path.length; i++) {
      const cell = path[i]
      const incoming = i === 0 ? 8 : side(path[i - 1] - cell)
      const outgoing = i === path.length - 1 ? 2 : side(path[i + 1] - cell)
      tiles[cell] = turn(incoming | outgoing, turns[i])
    }
    return { tiles, start: path[turns.findIndex(n => n !== 0)] }
  }

  function neighbor(cell, direction) {
    if (cell % 5 === 0 && direction === 8 || cell % 5 === 4 && direction === 2) return
    const next = cell + step[direction]
    if (next >= 0 && next < 15) return next
  }

  function trace(tiles) {
    const lit = new Set()
    let cell = 5, from = 8
    while (cell !== undefined && !lit.has(cell) && (tiles[cell] & from)) {
      lit.add(cell)
      const to = tiles[cell] ^ from
      if (cell === 9 && to === 2) return { lit, won: true }
      cell = neighbor(cell, to)
      from = opposite[to]
    }
    return { lit, won: false }
  }

  return { levels: levels.length, puzzle, turn, trace, neighbor }
})()

if (typeof module !== 'undefined') module.exports = Circuit
