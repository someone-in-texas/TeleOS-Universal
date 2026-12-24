'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { summarize } = require('../src/checks/timing.cjs')

test('WEB-09 preserve the readings and report median, nearest-rank p95 and stalls', () => {
  const samples = [39, 16, 34, 88, ...Array(8).fill(14), ...Array(8).fill(19)]
  const original = samples.slice()
  assert.deepEqual(summarize(samples, samples.length),
    { samples: 20, medianMs: 19, p95Ms: 39, maxMs: 88, over34ms: 2 })
  assert.deepEqual(samples, original)
  assert.equal(summarize([8, 17.234], 2).medianMs, 12.62)
  assert.equal(summarize([8, 10, 9], 3).medianMs, 9)
})

test('BUILD-05 an empty, incomplete, stopped or non-monotonic clock is inconclusive', () => {
  for (const data of [[], [0], [0, 0, 0], [25, -1], [Infinity], [NaN]]) {
    assert.throws(() => summarize(data, data.length))
  }
  assert.throws(() => summarize([16, 18], 3))
})
