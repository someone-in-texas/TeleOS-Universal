'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, verifyDependencies, select, host, matchesCPU } = require('../tools/targets.cjs')
const matrix = require('../targets.json')
const { header } = require('./system-fixture.cjs')

test('BUILD-01 distinguish native program headers for all six targets', () => {
  for (const target of validate()) {
    const bytes = header(target)
    for (const selected of validate()) {
      assert.equal(matchesCPU(bytes, selected), selected === target)
    }
    for (const n of [0, 1, 6, 7]) assert.equal(matchesCPU(bytes.subarray(0, n), target), false)
    assert.equal(matchesCPU(bytes, { ...target, arch: 'unknown' }), false)
    assert.equal(matchesCPU(bytes, { ...target, platform: 'unknown' }), false)
    if (target.platform === 'win32') {
      assert.equal(matchesCPU(bytes.subarray(0, 85), target), false)
      bytes.writeUInt32LE(0xffffffff, 60)
      assert.equal(matchesCPU(bytes, target), false)
    }
  }
})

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
