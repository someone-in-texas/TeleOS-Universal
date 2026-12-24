'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { PassThrough } = require('node:stream')
const { setTimeout: wait } = require('node:timers/promises')
const { guardRuntime } = require('../tools/runtime-guard.cjs')

function fixture(timeout = 0) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  const signals = []
  const errors = []
  child.kill = signal => signals.push(signal)
  const expired = guardRuntime(child, timeout, { drain: 10, report: error => errors.push(error) })
  return { child, signals, errors, expired }
}

test('BUILD-01 drain final output after exit before accepting a normal close', async () => {
  const { child, expired, errors, signals } = fixture(5000)
  const output = []
  child.stdout.on('data', data => output.push(data.toString()))
  child.emit('exit', 0, null)
  const drained = once(child.stdout, 'end')
  child.stdout.end('last result')
  await drained
  child.emit('close', 0, null)
  await wait(20)
  assert.deepEqual(output, ['last result'])
  assert.equal(expired(), false)
  assert.deepEqual([errors, signals], [[], []])
})

test('BUILD-01 stop waiting for an inherited pipe without signalling an exited runtime', async () => {
  for (const timeout of [0, 5000]) {
    const { child, expired, errors, signals } = fixture(timeout)
    const dropped = once(child.stdout, 'close')
    child.emit('exit', 1, null)
    await dropped
    child.emit('close', 1, null)
    assert.ok(expired())
    assert.deepEqual(signals, [])
    assert.deepEqual(errors, ['Runtime output stayed open after exit'])
  }
})

test('BUILD-01 a smoke deadline fails even if a late exit reports success', async () => {
  const { child, expired, errors, signals } = fixture(10)
  await once(child.stdout, 'close')
  child.emit('exit', 0, null)
  child.emit('close', 0, null)
  assert.ok(expired())
  assert.deepEqual(signals, ['SIGKILL'])
  assert.deepEqual(errors, ['Native smoke test timed out'])
})

test('BUILD-01 a close without exit cancels the guard after a failed spawn', async () => {
  const { child, expired, errors, signals } = fixture(1)
  child.emit('close', -1, null)
  await wait(20)
  assert.equal(expired(), false)
  assert.deepEqual([errors, signals], [[], []])
})
