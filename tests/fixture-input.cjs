'use strict'
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')

// On macOS a synchronous pipe write of a large generated case list can
// stall while Python or Swift waits for EOF. Hand the child complete,
// read-only stdin and keep the same timeout, output limits and diagnostics.
function spawnFixtureSync(program, args, { input, ...options }, temp) {
  if (input === undefined) return spawnSync(program, args, options)
  const { stdio = ['pipe', 'pipe', 'pipe'] } = options
  if (!Array.isArray(stdio) || stdio[0] !== 'pipe') throw new TypeError('Expected piped fixture input')
  const folder = fs.mkdtempSync(path.join(temp ?? scratch().temp, 'fixture-'))
  try {
    const file = path.join(folder, 'stdin')
    fs.writeFileSync(file, input, { flag: 'wx', mode: 0o600 })
    const fd = fs.openSync(file, 'r')
    try {
      return spawnSync(program, args, { ...options, stdio: [fd, ...stdio.slice(1)] })
    } finally {
      fs.closeSync(fd)
    }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

module.exports = { spawnFixtureSync }
