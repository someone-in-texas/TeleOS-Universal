'use strict'
const assert = require('node:assert/strict')
const { spawnFixtureSync } = require('./fixture-input.cjs')

// A missing interpreter, a crash or a timeout cannot demonstrate that
// the builder deliberately refused invalid input. Require an exit code.
function command(program, args, options) {
  const result = spawnFixtureSync(program, args, { encoding: 'utf8', timeout: 30000, ...options })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  assert.ok(Number.isInteger(result.status))
  return result
}

function python(script, args = [], options) {
  const [program, ...prefix] = process.platform === 'win32' ? ['py', '-3'] : ['python3']
  return command(program, [...prefix, '-I', script, ...args], options)
}

module.exports = { command, python }
