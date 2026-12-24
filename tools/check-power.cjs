'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { nativePower } = require('../src/host/native-power.cjs')
const { scratch } = require('./scratch.cjs')
const { host } = require('./targets.cjs')

// Do not print actual readings, identifiers, absolute paths or device names.
async function run() {
  const [id, extra] = process.argv.slice(2)
  assert.equal(extra, undefined)
  const temp = fs.mkdtempSync(path.join(scratch().temp, 'power-'))
  try {
    const sample = nativePower(path.resolve(__dirname, '..'), id, temp)
    const first = sample()
    assert.equal(sample(), first)
    const seen = await first
    const next = await sample()
    for (const result of [seen, next]) {
      assert.ok(Object.isFrozen(result) && ['external', 'battery', 'desktop', 'unknown'].includes(result.kind))
    }
    const available = [seen, next].every(item => Number.isInteger(item.percent))
    console.log(host().id, 'received two power reports. Internal battery level available:', available)
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

run().catch(() => {
  console.error('Check the power reader build and platform support')
  process.exitCode = 1
})
