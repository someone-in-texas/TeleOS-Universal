'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, verifyDependencies, select, host } = require('../tools/targets.cjs')
const matrix = require('../targets.json')

test('six distinct runtime artifacts and extractors, including four primary targets', () => {
  verifyDependencies()
  assert.equal(validate().filter(t => t.support === 'primary').length, 4)
  assert.equal(host().arch, process.arch)
  assert.equal(select('linux-arm64').platform, 'linux')
  assert.throws(() => select('windows-ia32'))
})

test('missing ARM, relabelled archives, wrong support and unlocked versions fail', () => {
  for (const mutate of [
    c => c.targets.splice(1, 1), c => c.targets.push(c.targets[0]),
    c => { c.targets[3].arch = 'x64' }, c => { c.targets[0].sha256 = c.targets[1].sha256 },
    c => { c.targets[5].support = 'primary' }, c => { c.electron = 'latest' }
  ]) {
    const config = structuredClone(matrix)
    mutate(config)
    assert.throws(() => validate(config))
  }
})
