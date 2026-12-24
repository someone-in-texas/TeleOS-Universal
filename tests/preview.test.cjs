'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const test = require('node:test')

test('BUILD-01/03/04 verify and relocate both archive formats, refuse replacement, check all CPU headers', () => {
  const [python, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  const result = spawnSync(python, [...prefix, '-I', 'tests/preview.py'], { encoding: 'utf8', timeout: 30000 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /Ran 5 tests/)
})
