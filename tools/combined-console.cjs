'use strict'
const assert = require('node:assert/strict')

// The two real desktops share one build and all three helpers. Each owns a
// separate scratch directory and process tree. Only the launcher can emit
// a complete result, after both children exit and the normal checks pass.
const sessions = ['play', 'library']

function read(lines, part, target) {
  const tag = 'TELEOS_SESSION '
  assert.ok(lines.length === 1 && lines[0].startsWith(tag) && lines[0].length <= 65536)
  const row = JSON.parse(lines[0].slice(tag.length))
  assert.ok(tag + JSON.stringify(row) === lines[0] && row.part === part && row.target === target)
  assert.ok(row.access === true && row.arch === target.split('-')[1] && typeof row.electron === 'string')
  assert.ok(['hidden', 'available'].includes(row.nativePower) && typeof row.softwareOutput === 'boolean')
  assert.ok(row.result && typeof row.result === 'object' && !Array.isArray(row.result))
  return row
}

async function combinedConsole(target, launch, accept, now = () => performance.now(), schedule = 'parallel') {
  assert.ok(schedule === 'split' || schedule === 'parallel')
  const ready = Promise.withResolvers()
  const run = async (part, deadline) => {
    if (part === 'play') assert.ok(await ready.promise && now() < deadline, 'Library did not open in time')
    const lines = []
    const receive = line => {
      if (part === 'library' && /^Console check \+\d{1,3}\.\ds  Home$/.test(line)) ready.resolve(true)
      if (!line.startsWith('TELEOS_')) return false
      if (lines.length < 2) lines.push(line)
      return true
    }
    try {
      const passed = await launch(part, deadline, receive)
      assert.ok(passed && now() <= deadline, 'Combined console failed in ' + part)
      return read(lines, part, target)
    } finally {
      if (part === 'library') ready.resolve(false)
    }
  }
  let play, library
  if (schedule === 'split') {
    // Controller, power and channel services run together in EACH real console.
    // Wait for a clean exit before opening another isolated console on the VM.
    library = await run('library', now() + 90000)
    play = await run('play', now() + 90000)
  } else {
    // Opt-in contention check. Drain both children even when one fails.
    const deadline = now() + 90000
    const checks = await Promise.allSettled(sessions.map(part => run(part, deadline)))
    for (const check of checks) if (check.status === 'rejected') throw check.reason
    play = checks[0].value
    library = checks[1].value
  }
  assert.ok(play.electron === library.electron && play.softwareOutput === library.softwareOutput)
  assert.deepEqual(play.result.runtime, { arch: play.arch, electron: play.electron })
  assert.ok(play.result.softwareOutput === play.softwareOutput && play.result.nativePower === play.nativePower)
  assert.ok(play.result.virtualControllers === true && play.result.orbit === true && play.result.liveFlight === true)
  assert.ok(library.result.padInstalls === true && library.result.shutdown === true && library.result.channelMarkers === true)
  for (const key of Object.keys(library.result)) assert.ok(!Object.hasOwn(play.result, key))
  for (const key of ['target', 'coreAccess', 'sessions', 'schedule']) {
    assert.ok(!Object.hasOwn(play.result, key) && !Object.hasOwn(library.result, key))
  }
  const row = { ...play.result, ...library.result, target, sessions, schedule, coreAccess: play.access && library.access }
  const line = 'TELEOS_CONSOLE ' + JSON.stringify(row)
  assert.ok(accept(line), 'Missing or incomplete combined console result')
  return line
}

module.exports = { combinedConsole }
