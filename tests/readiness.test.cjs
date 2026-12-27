'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { python } = require('./build-command.cjs')

test('runner rejects incomplete checks, unsupported volumes, GPU failures and unsafe reports', () => {
  const result = python('tests/readiness_checks.py')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /\bOK\b/)
})

test('the progress reporter keeps interrupted test locations and omits arbitrary test content', async () => {
  const progress = require('../tools/test-progress.cjs')
  const items = [
    { type: 'test:dequeue', data: { file: __filename, line: 42, name: 'private title' } },
    { type: 'test:complete', data: { file: __filename, line: 42, details: { passed: false, error: 'sensitive' } } },
    { type: 'test:dequeue', data: { file: 'arbitrary', line: 21 } },
    { type: 'test:dequeue', data: { file: __filename, line: 'bad' } }
  ]
  const rows = await Array.fromAsync(progress(items))
  assert.equal(rows.length, 2)
  assert.match(rows[0], /^Test marker start [1-9][0-9]{0,2} 42\n$/)
  assert.equal(rows[1], rows[0].replace('start', 'fail'))
})
