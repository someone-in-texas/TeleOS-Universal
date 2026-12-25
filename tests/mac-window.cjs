'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { spawnFixtureSync } = require('./fixture-input.cjs')
const { readDirect } = require('../src/packages/files.cjs')
const { readers } = require('./mac-readers.cjs')

function windowSource() {
  const file = path.resolve(__dirname, '../.local/inputs/wheel/Sources/TeleOS/ConsoleWindow.swift')
  const bytes = readDirect(file, 32768)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'd91644c3499aefe2d7e64274b86230e9dace58f8d24c94e94b456197bc1e4396')
  return bytes.toString('utf8')
}

// Compile a verified part of ConsoleWindow against synthetic event fields.
// Neither comparison instantiates AppKit or inspects the desktop.
function windowCheck(fixture, first, after, inputs) {
  return readers(({ home, env, compile }) => {
    const source = windowSource()
    const start = source.indexOf(first)
    const end = source.indexOf(after, start)
    assert.ok(start >= 0 && end > start)
    const template = fs.readFileSync(path.join(__dirname, fixture), 'utf8')
    const marker = '    // Insert the verified method here.'
    assert.equal(template.split(marker).length, 2)
    const exe = compile(template.replace(marker, () => source.slice(start, end)))
    const result = spawnFixtureSync(exe, [], { env, cwd: home, input: JSON.stringify(inputs),
      encoding: 'utf8', timeout: 30000, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'inherit'] })
    if (result.error) throw result.error
    assert.equal(result.status, 0)
    return JSON.parse(result.stdout)
  })
}

module.exports = { windowCheck, windowSource }
