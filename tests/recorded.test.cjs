'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { checkResults } = require('./recorded.cjs')

test('PAD-07 and PAD-16 reproduce the recorded gate, seat and visibility decisions', () => {
  assert.deepEqual(require('./mac-input.cjs')(), { traces: 3010, moves: 300, masks: 64 })
})

test('UPD-05, UPD-06 and UPD-07 reproduce the recorded URL, trailer, version and tag results', () => {
  assert.deepEqual(require('./mac-identity.cjs')(), {
    urls: 1028, branches: 156, messages: 120, versions: 137, pairs: 14400, tags: 2466
  })
})

test('UPD-06 and UPD-09 reproduce the recorded release fields and decisions without a package download', () => {
  assert.deepEqual(require('./mac-releases.cjs')(), { accepted: 560, rejected: 3274, bundled: 0 })
})

test('CART-02 and CART-03 reproduce the recorded acceptance and fields for each manifest', () => {
  assert.deepEqual(require('./mac-cartridges.cjs')(), { accepted: 83, rejected: 84 })
})

test('CART-04 and CART-05 reproduce the recorded asset bodies, headers and denials', async () => {
  assert.deepEqual(await require('./mac-assets.cjs')(), {
    checks: 152, counts: { 200: 69, 206: 18, 403: 5, 404: 2, 416: 58 }
  })
})

test('missing cases or disagreement with a live reader cannot establish a reference', () => {
  const cases = { quiet: ['message'] }
  const actual = { quiet: [true] }
  assert.throws(() => checkResults('identity', cases, actual), /Review identity/)
  assert.throws(() => checkResults('identity', cases, actual, null), /Missing Mac results/)
  assert.throws(() => checkResults('identity', cases, actual, { quiet: [false] }), /identity quiet case 1/)
})
