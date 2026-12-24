'use strict'
const fs = require('node:fs')

// Simulate a volume whose metadata is unchanged within one clock tick.
// Keep device and inode numbers, modes and actual file sizes intact.
function coarseClock(t) {
  for (const name of ['lstatSync', 'fstatSync']) {
    const raw = fs[name]
    t.mock.method(fs, name, (...args) => {
      const stat = raw(...args)
      if (typeof stat?.ino === 'bigint') {
        stat.ctimeNs = stat.mtimeNs = 1n
        if (stat.isDirectory()) {
          stat.nlink = 2n
          stat.size = 4096n
        }
      }
      return stat
    })
  }
}

module.exports = { coarseClock }
