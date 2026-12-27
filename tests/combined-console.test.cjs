'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { combinedConsole } = require('../tools/combined-console.cjs')

const target = 'windows-x64'
const output = row => 'TELEOS_SESSION ' + JSON.stringify(row)
const accept = line => {
  assert.ok(line.startsWith('TELEOS_CONSOLE '))
  const row = JSON.parse(line.slice('TELEOS_CONSOLE '.length))
  return row.shutdown === true && row.saveData === true && row.coreAccess === true
}

function observation(part) {
  const runtime = { arch: 'x64', electron: 'example' }
  const state = { nativePower: 'hidden', softwareOutput: true }
  const result = part === 'play' ? {
    runtime, ...state, virtualControllers: true, liveFlight: true, orbit: true, saveData: true
  } : { shutdown: true, padInstalls: true, channelMarkers: true }
  return { part, target, access: true, ...runtime, ...state, result }
}

test('SETUP-04 both sessions start before either finishes and share one wall clock limit', async () => {
  const done = Promise.withResolvers()
  const order = []
  const result = await combinedConsole(target, async (part, deadline, receive) => {
    order.push(part)
    assert.equal(deadline, 90120)
    assert.equal(receive('ordinary progress'), false)
    assert.equal(receive(output(observation(part))), true)
    if (part === 'library') done.resolve()
    await done.promise
    order.push('exit')
    return true
  }, accept, () => 120)
  assert.deepEqual(order, ['play', 'library', 'exit', 'exit'])
  const row = JSON.parse(result.slice('TELEOS_CONSOLE '.length))
  assert.deepEqual(row.sessions, ['play', 'library'])
  assert.ok(row.virtualControllers && row.shutdown && row.channelMarkers && row.coreAccess)
})

test('SETUP-04 reject absent, repeated, contradictory, malformed and mismatched child results', async () => {
  for (const part of ['play', 'library']) {
    for (const invalid of [() => [], row => [output(row), output(row)],
      row => ['TELEOS_CONSOLE {}', output(row)], () => ['TELEOS_SESSION broken'],
      row => [output(row).replace('{"part"', '{"part":"play","part"')],
      row => [output({ ...row, target: 'windows-arm64' })],
      row => [output({ ...row, part: 'unknown' })], row => [output({ ...row, access: false })],
      row => [output({ ...row, softwareOutput: false })], row => [output({ ...row, arch: 'arm64' })],
      row => [output({ ...row, nativePower: 'off' })], row => [output({ ...row, electron: 'other' })],
      row => [output({ ...row, result: { ...row.result, coreAccess: true } })],
      row => [output({ ...row, result: { ...row.result, [part === 'play' ? 'shutdown' : 'liveFlight']: true } })],
      row => [output({ ...row, result: { ...row.result, [part === 'play' ? 'saveData' : 'padInstalls']: false } })]
    ]) {
      let accepted = false
      await assert.rejects(combinedConsole(target, async (name, _, receive) => {
        const row = observation(name)
        for (const line of part === name ? invalid(row) : [output(row)]) receive(line)
        return true
      }, line => { accepted = accept(line); return accepted }))
      assert.equal(accepted, false)
    }
  }
})

test('SETUP-04 drain the other session after an error, reject late or nonzero exits and enforce full validation', async () => {
  for (const reason of ['error', 'status', 'late', 'validation']) {
    const drained = []
    let time = 9
    await assert.rejects(combinedConsole(target, async (part, _, receive) => {
      if (part === 'play' && reason === 'error') throw new Error('failed to launch')
      receive(output(observation(part)))
      await new Promise(resolve => setImmediate(resolve))
      drained.push(part)
      if (part === 'library' && reason === 'late') time += 90001
      return !(part === 'play' && reason === 'status')
    }, line => reason !== 'validation' && accept(line), () => time))
    assert.ok(drained.includes('library'))
  }
})
