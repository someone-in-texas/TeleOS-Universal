'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { waitForStart } = require('../src/updates/system-start.cjs')

const pid = process.pid + 1
const proof = Object.freeze({ application: 'TeleOS-Universal', entry: 'Selected', binary: 'Selected',
  target: 'macos-arm64', version: '0.0.0', build: 7, identity: 'A', library: 'B', challenge: 'C' })

function run(inspect, delay = 0) {
  let now = 1000
  const start = now
  const samples = [], sleeps = []
  const handle = {
    pid, inspect() {
      samples.push(now - start)
      return { pid, ...inspect(now - start) }
    },
    terminate() { assert.fail('Never kill a live app') }
  }
  const clock = { now: () => now, wait(ms) { now += ms + delay; sleeps.push(ms) } }
  return waitForStart(handle, proof, clock).then(status => ({ status, samples, sleeps }))
}

test('UPD-12 distinguish an authenticated ready process from an unrelated, dead or old one', async () => {
  const ready = () => ({ state: 'ready', proof: { ...proof } })
  for (const value of [undefined, 0, -1, 2 ** 32, 1.2, process.pid, String(pid)]) {
    assert.equal(await waitForStart({ pid: value, inspect: ready }, proof), 'invalid')
  }
  assert.equal(await waitForStart({ pid, inspect: ready }), 'invalid')
  const success = await run(t => t >= 200 ? ready() : { state: 'starting' })
  assert.deepEqual(success, { status: 'ready', samples: [0, 100, 200], sleeps: [100, 100] })
  const crash = await run(t => ({ state: t < 70 ? 'starting' : 'exited' }))
  assert.equal(crash.status, 'exited')
  for (const key of Object.keys(proof)) {
    assert.equal((await run(() => ({ state: 'ready', proof: { ...proof, [key]: 'other' } }))).status, 'pending')
  }
  assert.equal((await run(() => ({ ...ready(), pid: pid + 5 }))).status, 'pending')
  assert.equal((await run(() => { throw new Error('lost status') })).status, 'pending')
  assert.equal((await run(() => ({ state: 'ready', get proof() { throw new Error('lost proof') } }))).status, 'pending')
  const lost = { get pid() { throw new Error('lost ID') }, inspect: () => ({ state: 'exited', pid }) }
  assert.equal(await waitForStart(lost, proof, undefined, pid), 'pending')
})

test('UPD-12 poll every 100 ms up to 20 seconds and preserve a slow live launch at the boundary', async () => {
  const trial = async (last, delay) => run(t => t < 20000 ? { state: 'starting' } : last, delay)
  const slow = await trial({ state: 'starting' })
  assert.equal(slow.status, 'pending')
  assert.equal(slow.samples.at(-1), 20000)
  assert.deepEqual(slow.sleeps, Array(200).fill(100))
  assert.equal((await trial({ state: 'ready', proof })).status, 'pending')
  assert.equal((await trial({ state: 'exited' })).status, 'exited')
  const late = await trial({ state: 'starting' }, 3)
  assert.equal(late.sleeps.at(-1), 18)
  assert.equal(late.samples.at(-1), 20003)
})
