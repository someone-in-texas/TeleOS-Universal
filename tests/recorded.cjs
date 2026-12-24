'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

// Swift dictionary order is unspecified. Preserve array order, reject
// values JSON would silently coerce, and compare each outcome group.
function digest(value) {
  const bytes = JSON.stringify(value, (_, item) => {
    if (Array.isArray(item) || item === null || ['boolean', 'string'].includes(typeof item)) return item
    if (typeof item === 'number' && Number.isFinite(item)) return item
    assert.ok(typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype)
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
  })
  return createHash('sha256').update(bytes).digest('hex')
}

function checkResults(name, cases, observed, mac) {
  if (mac !== undefined) {
    assert.ok(mac && typeof mac === 'object', 'Missing Mac results for ' + name)
    assert.deepEqual(Object.keys(observed).sort(), Object.keys(mac).sort())
    for (const [group, rows] of Object.entries(observed)) {
      assert.ok(Array.isArray(rows) && Array.isArray(mac[group]), group)
      assert.equal(rows.length, mac[group].length, group)
      rows.forEach((row, index) => assert.deepEqual(row, mac[group][index], name + ' ' + group + ' case ' + (index + 1)))
    }
  }
  const result = { inputs: digest(cases) }
  for (const [group, rows] of Object.entries(mac || observed)) {
    assert.ok(Array.isArray(rows) && rows.length > 0, group)
    result[group] = { rows: rows.length, sha256: digest(rows) }
  }
  // Only the live Mac comparison may print candidate pins. The offline
  // check always verifies the reviewed file and neither path writes to it.
  if (mac && process.argv[2] === '--show-reference') {
    console.log(JSON.stringify({ [name]: result }))
    return
  }
  const pin = require('../reference/mac/checks.json')
  assert.equal(pin.revision, 'fc3e814f16f52e65c06a2c87944fab8f150630aa')
  assert.deepEqual(result, pin[name], 'Review ' + name + ' inputs and results against the pinned Mac reader')
}

module.exports = { checkResults }
