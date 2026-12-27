'use strict'
const { test, mock } = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { version } = require('../reference/sdl.json')

// Exercise OS pipe boundaries without opening a device or starting a helper.
const spawn = mock.method(cp, 'spawn', () => Object.assign(new EventEmitter(), {
  stdin: new PassThrough(), stdout: new PassThrough()
}))
const { PadService } = require('../src/input/service.cjs')
spawn.mock.restore()

function seat(tail = '') {
  const events = []
  const service = new PadService({ binary: process.execPath, mode: 'virtual', version },
    event => events.push(event.kind), () => events.push('lost'))
  const child = service.child
  child.stdout.write('ready 2 virtual ' + version + ' 0\nadd 1 1 0 0 0\n' + tail)
  assert.deepEqual(events, ['add'])
  return { service, child, events }
}

test('PAD-05 a final report split across close is validated without dispatching input', async () => {
  const end = 'power 1 3 64\ndrop 1\n'
  for (let split = 0; split < end.length; ++split) {
    const { service, child, events } = seat()
    child.stdout.write(end.slice(0, split))
    const prior = [...events]
    const closed = service.close()
    assert.equal(service.close(), closed)
    child.stdout.write(end.slice(split))
    child.emit('close', 0)
    assert.equal(await closed, true, 'split ' + split)
    assert.deepEqual(events, prior)
  }
})

test('PAD-05 truncated input, malformed data or abnormal shutdown still fail', async () => {
  for (const [tail, rest, code, reason] of [
    ['dro', 'p 1', 0, 'partial'],
    ['', 'drop 2\n', 0, 'protocol'],
    ['', 'drop 1\nbad\n', 0, 'protocol'],
    ['', '', 3, 'exit']
  ]) {
    const { service, child, events } = seat(tail)
    const closed = service.close()
    child.stdout.write(rest)
    child.emit('close', code)
    assert.equal(await closed, false)
    assert.equal(service.shutdownIssue, reason)
    assert.deepEqual(events, ['add'])
  }
})

test('PAD-05 unexpected service exit still revokes the connection', async () => {
  const { service, child, events } = seat()
  child.emit('close', 0)
  assert.deepEqual(events, ['add', 'lost'])
  assert.equal(await service.close(), false)
  assert.equal(service.shutdownIssue, 'exit')
})

test('PAD-05 a service that misses the one-second exit deadline cannot pass', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { service, child } = seat()
  const kills = []
  child.kill = signal => { kills.push(signal); return true }
  const closing = service.close()
  t.mock.timers.tick(999)
  assert.deepEqual(kills, [])
  t.mock.timers.tick(1)
  assert.deepEqual(kills, ['SIGKILL'])
  child.emit('close', null)
  assert.equal(await closing, false)
  assert.equal(service.shutdownIssue, 'timeout')
})
