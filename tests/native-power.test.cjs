'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setImmediate: turn } = require('node:timers/promises')
const { parsePower } = require('../src/host/native-power.cjs')
const { watchPower } = require('../src/host/power.cjs')

test('HOST-07 parse only a complete host-owned supply report', () => {
  assert.deepEqual(parsePower('P1 dc internal 700 5000 0\n'), { kind: 'battery', percent: 14 })
  assert.deepEqual(parsePower('P1 ac internal 13 100 1\r\n'), { kind: 'external', percent: 13, charging: true })
  assert.deepEqual(parsePower('P1 ac internal 500 500 0\n'), { kind: 'external', percent: 100, charging: false })
  assert.deepEqual(parsePower('P1 ac unavailable -1 -1 0\n'), { kind: 'external', percent: null, charging: false })
  assert.deepEqual(parsePower('P1 ac absent -1 -1 0\n'), { kind: 'desktop' })
  for (const line of ['P1 dc unavailable -1 -1 0', 'P1 unknown internal 14 100 0',
    'P1 dc internal 14 100 1', 'P1 dc internal -1 100 0', 'P1 dc internal 12 0 0']) {
    assert.deepEqual(parsePower(line + '\n'), { kind: 'unknown' })
  }
  const line = 'P1 dc internal 14 100 0\n'
  for (const text of [null, 42, 'P2 dc internal 14 100 0\n', 'P1 dc internal -2 100 0\n', line + line,
    line.trim(), line + '\n', line + 'x', 'P1 ac absent 1 2 0\n', 'P1 ac unavailable -1 -1 1\n',
    'P1 dc internal 014 100 0\n', 'P1 ac internal 0 2147483648 0\n', 'P1 dc internal 0 1 2\n',
    Buffer.from(line), 'P1 dc internal 50.0 100 0\n', 'P1 ac internal 30 100 1 \n']) {
    assert.throws(() => parsePower(text))
  }
})

test('HOST-07 sample on start and wake, refresh once after a burst and discard obsolete readings', async t => {
  const monitor = new EventEmitter()
  const pending = []
  const readings = [], errors = []
  const watch = watchPower(monitor, () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    value => readings.push(value), error => errors.push(error))
  t.after(watch.close)
  await turn()
  assert.equal(pending.length, 1)
  pending[0].resolve({ kind: 'desktop' })
  await watch.initial
  monitor.emit('on-battery')
  await turn()
  assert.equal(pending.length, 2)
  for (const event of ['resume', 'unlock-screen', 'on-ac']) monitor.emit(event)
  await turn()
  assert.equal(pending.length, 2)
  pending[1].resolve({ kind: 'battery', percent: 4 })
  await turn()
  assert.equal(pending.length, 3)
  assert.deepEqual(readings, [{ kind: 'desktop' }])
  const external = { kind: 'external', percent: 6, charging: true }
  pending[2].resolve(external)
  await turn()
  assert.deepEqual(readings, [{ kind: 'desktop' }, external])
  monitor.emit('resume')
  await turn()
  pending[3].reject(new Error('Host busy'))
  await turn()
  assert.deepEqual(readings.at(-1), { kind: 'unknown' })
  monitor.emit('unlock-screen')
  await turn()
  watch.close()
  pending[4].resolve({ kind: 'battery', percent: 1 })
  monitor.emit('resume')
  await turn()
  assert.equal(pending.length, 5)
  assert.deepEqual(readings.at(-1), { kind: 'unknown' })
  assert.deepEqual(errors, [])
  assert.deepEqual(monitor.eventNames(), [])
})

test('HOST-07 immediate shutdown suppresses even the deferred initial read', async () => {
  const monitor = new EventEmitter()
  let reads = 0, notices = 0
  const watch = watchPower(monitor, () => reads++, () => notices++, assert.fail)
  watch.close()
  await watch.initial
  assert.equal(reads, 0)
  assert.equal(notices, 0)
  assert.deepEqual(monitor.eventNames(), [])
})

test('SETUP-04 identify child failures without disclosing OS details or tolerating broken replies', () => {
  const { powerResult } = require('../src/host/native-power.cjs')
  const desktop = 'P1 ac absent -1 -1 0\r\n'
  assert.deepEqual(powerResult(null, desktop, ''), { kind: 'desktop' })
  assert.ok(Object.isFrozen(powerResult(null, desktop, '')))
  assert.deepEqual(powerResult(null, 'P1 unknown absent -1 -1 0\n', ''), { kind: 'unknown' })
  for (const [expected, details, stderr] of [
    ['launch', { code: 'EACCES' }], ['exit', { code: 1 }], ['timeout', { killed: true }],
    ['timeout', { code: 'ETIMEDOUT' }], ['signal', { signal: 'SIGTERM' }],
    ['size', { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }],
    ['stderr', null, 'private diagnostic'], ['format', null]
  ]) {
    const error = details && Object.assign(new Error('private path'), details)
    assert.throws(() => powerResult(error, expected === 'format' ? 'private' : desktop, stderr), {
      message: 'Power reading unavailable (' + expected + ')'
    })
  }
})
