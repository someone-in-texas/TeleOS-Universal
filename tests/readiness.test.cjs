'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { python } = require('./build-command.cjs')

test('runner rejects incomplete checks, unsupported volumes, GPU failures and unsafe reports', () => {
  const result = python('tests/readiness_checks.py')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /\bOK\b/)
})
