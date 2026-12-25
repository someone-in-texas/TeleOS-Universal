'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { scratch } = require('../tools/scratch.cjs')
const { spawnFixtureSync } = require('./fixture-input.cjs')

function directory(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'stdin check-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

test('large comparison fixtures arrive byte for byte and leave both output streams intact', t => {
  const dir = directory(t)
  const input = JSON.stringify(['✓🎮'.repeat(180000), 'end'])
  const child = `
    const fs = require('node:fs')
    if (!fs.fstatSync(0).isFile()) process.exit(3)
    process.stdout.write(fs.readFileSync(0))
    process.stderr.write('done')
  `
  const result = spawnFixtureSync(process.execPath, ['-e', child], {
    input, encoding: 'utf8', timeout: 15000, maxBuffer: 2 * 1024 * 1024
  }, dir)
  assert.ifError(result.error)
  assert.equal(result.status, 0)
  assert.equal(result.stdout, input)
  assert.equal(result.stderr, 'done')
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('fixture cleanup survives missing executables and rejected spawn options', t => {
  const dir = directory(t)
  const input = '[]'
  const missing = spawnFixtureSync(path.join(dir, 'absent'), [], { input }, dir)
  assert.equal(missing.error.code, 'ENOENT')
  assert.throws(() => spawnFixtureSync(process.execPath, [], { input, timeout: -1 }, dir),
    { code: 'ERR_OUT_OF_RANGE' })
  assert.deepEqual(fs.readdirSync(dir), [])
})
