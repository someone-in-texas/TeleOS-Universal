'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { offers, reminder } = require('../src/updates/resolver.cjs')

const original = { version: '1', digest: 'first', commit: 'a'.repeat(40) }
const next = { version: '2', digest: 'second', commit: 'b'.repeat(40) }
const tag = { name: 'v2.0', commit: next.commit }

test('UPD-06 version policy ignores metadata and redundant revisions and preserves prerelease ordering', () => {
  const current = { ...original, policy: 'version' }
  assert.equal(offers(current, next), true)
  assert.equal(offers(current, { ...next, version: '1.0.0+2' }), false)
  assert.equal(offers(current, { ...next, version: '1-beta' }), false)
  assert.equal(offers(current, { ...next, commit: current.commit }), false)
  assert.equal(offers(current, { ...next, commit: undefined }), true)
  assert.throws(() => offers(current, { ...next, version: 'future' }))
  assert.equal(reminder(current, { ...next, version: '2-rc.1+arm' }), '2.0.0-rc.1')
  assert.equal(reminder(current, next), '2.0.0')
})

test('UPD-06 installed policy controls both tagged and untagged transitions', () => {
  const current = { ...original, policy: 'release' }
  assert.equal(offers(original, { ...next, policy: 'release' }), true)
  assert.equal(offers(current, { ...next, policy: 'commit', tag }), true)
  assert.throws(() => offers(current, { ...next, policy: 'commit' }))
  assert.throws(() => offers(current, { ...next, tag: { name: tag.name, commit: original.commit } }))
  assert.throws(() => offers(original, { ...next, tag }))
  assert.throws(() => offers({ ...original, policy: 'commit' }, { ...next, tag }))
})

test('UPD-06 commit and legacy labels use their own fallback for shared copies and dismissal keys', () => {
  const shared = { ...original, commit: undefined }
  const follow = { ...shared, policy: 'commit' }
  assert.equal(offers(follow, { ...next, digest: shared.digest }), false)
  assert.equal(offers(follow, { ...next, version: '0' }), true)
  assert.equal(reminder(follow, next), next.commit)
  assert.equal(offers(original, { ...next, version: '0', digest: original.digest }), true)
  assert.equal(offers(original, { ...next, commit: original.commit }), false)
  assert.equal(reminder(original, next), next.version)
  assert.equal(reminder(original, { ...next, version: original.version }), next.commit)
  assert.equal(offers(shared, { ...next, version: undefined }), true)
  assert.equal(offers(shared, { ...original, version: undefined }), false)
  for (const [first, second, result] of [
    ['Build 9', 'build 10', true], ['Build 01', 'BUILD 1', false], ['build 2b', 'build 2A', false],
    ['v1.0', 'v1.0a', true], ['é', 'e\u0301', false], ['X', 'x', false]
  ]) assert.equal(offers({ ...shared, version: first }, { ...next, version: second }), result)
})
