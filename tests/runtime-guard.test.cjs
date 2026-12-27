'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { PassThrough } = require('node:stream')
const { setTimeout: wait } = require('node:timers/promises')
const { guardRuntime, libraryProgress } = require('../tools/runtime-guard.cjs')

function fixture(timeout = 0, library) {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  const signals = []
  const errors = []
  child.kill = signal => signals.push(signal)
  const expired = guardRuntime(child, timeout, { drain: 10, library, report: error => errors.push(error) })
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

test('SETUP-04 only single Windows helper runs can finish the library after 90 seconds', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const controller = { controllerBuild: 'pads' }
  for (const options of [{}, { powerBuild: 'power', channelBuild: 'updates' },
    { ...controller, channelBuild: 'updates' }, { ...controller, channelBuild: 'updates', powerBuild: 'power' },
    { ...controller, powerBuild: 'power' }, { ...controller, snapshot: true }, { ...controller, deadline: 1 }]) {
    assert.equal(libraryProgress('windows-x64', options), undefined)
  }
  for (const target of ['linux-x64', 'macos-arm64', 'windows-unknown']) {
    assert.equal(libraryProgress(target, controller), undefined)
    assert.equal(libraryProgress(target, { powerBuild: 'power' }), undefined)
  }
  const step = (check, name) => check.observe('Console check +27.0s  ' + name)
  const pads = libraryProgress('windows-x64', controller)
  const updates = libraryProgress('windows-arm64', { channelBuild: 'updates' })
  const power = libraryProgress('windows-x64', { powerBuild: 'power' })
  const stalled = libraryProgress('windows-x64', controller)
  const early = libraryProgress('windows-arm64', { powerBuild: 'power' })
  const first = fixture(90000, pads)
  const second = fixture(90000, updates)
  const third = fixture(90000, stalled)
  const fourth = fixture(90000, power)
  const fifth = fixture(90000, early)
  step(early, 'Home')
  step(early, 'Resume game')
  step(early, 'Shop management')
  for (const check of [pads, updates, stalled, power]) {
    step(check, 'Local games')
    step(check, 'Home')
    step(check, 'Resume game')
    check.observe('Virtual controllers')
    step(check, 'Local games')
  }
  assert.ok(updates.reached() && power.reached() && !early.reached())
  assert.ok(!pads.reached() && !stalled.reached())
  step(pads, 'Virtual controllers')
  step(pads, 'Local games')
  t.mock.timers.tick(90000)
  assert.deepEqual(third.signals, ['SIGKILL'])
  assert.ok(!first.expired() && !second.expired() && !fourth.expired())
  assert.deepEqual(fifth.signals, ['SIGKILL'])
  second.child.emit('exit', 0, null)
  second.child.emit('close', 0, null)
  t.mock.timers.tick(29999)
  assert.deepEqual(first.signals, [])
  step(pads, 'Local games')
  t.mock.timers.tick(1)
  assert.deepEqual(first.signals, ['SIGKILL'])
  assert.ok(first.expired() && !second.expired())
  assert.equal(first.errors.at(-1), 'Native smoke test timed out')
  assert.deepEqual(fourth.signals, ['SIGKILL'])
  assert.deepEqual(fourth.errors, first.errors)
  assert.deepEqual(third.errors, ['Native smoke test timed out'])
})
