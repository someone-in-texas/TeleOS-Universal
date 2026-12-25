'use strict'
const assert = require('node:assert/strict')
const { python } = require('./build-command.cjs')
const test = require('node:test')

test('BUILD-01/03/04 verify and relocate both archive formats, refuse replacement, check CPU headers and controller builds', () => {
  const result = python('tests/preview.py')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /Ran 8 tests/)
})

test('BUILD-01 assemble both Mac app layouts with inert bytes and reject changed resources', () => {
  const result = python('tests/mac_app.py')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /Ran 3 tests/)
})
