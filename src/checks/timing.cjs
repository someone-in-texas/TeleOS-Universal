'use strict'
const assert = require('node:assert/strict')
const { read } = require('./renderer.cjs')

async function cadence(count, prior) {
  const samples = []
  prior ??= await new Promise(requestAnimationFrame)
  for (let i = 0; i < count; i++) {
    const now = await new Promise(requestAnimationFrame)
    samples.push(now - prior)
    prior = now
  }
  return { samples, last: prior }
}

function summarize(values, count) {
  assert.equal(values.length, count)
  assert.ok(values.every(n => Number.isFinite(n) && n >= 0) && values.some(n => n > 0))
  const sorted = values.slice().sort((a, b) => a - b)
  const round = value => Math.round(value * 100) / 100
  const middle = (count - 1) / 2
  const median = (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2
  return { samples: count, medianMs: round(median), p95Ms: round(sorted[Math.ceil(.95 * count) - 1]),
    maxMs: round(sorted[count - 1]), over34ms: values.filter(value => value > 34).length }
}

// Keep each renderer request within the normal six-second test budget.
async function timing(contents, count) {
  const values = []
  let prior = null
  while (values.length < count) {
    const batch = Math.min(30, count - values.length)
    const { samples, last } = await read(contents, cadence, batch, prior)
    assert.equal(samples.length, batch)
    values.push(...samples)
    prior = last
  }
  return summarize(values, count)
}

module.exports = { summarize, timing }
