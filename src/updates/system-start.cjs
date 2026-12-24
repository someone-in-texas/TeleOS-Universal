'use strict'
const { setTimeout: wait } = require('node:timers/promises')
const { isDeepStrictEqual } = require('node:util')

const time = Object.freeze({ now: () => performance.now(), wait })

function inspectStart(handle, expected, pid) {
  try {
    const reply = handle.inspect()
    if (reply?.pid !== pid || handle.pid !== pid) return 'pending'
    if (reply.state === 'exited') return 'exited'
    if (reply.state === 'ready') return isDeepStrictEqual(reply.proof, expected) ? 'ready' : 'pending'
    return reply.state === 'starting' ? 'starting' : 'pending'
  } catch { return 'pending' }
}

// The native launcher owns the process handle and authenticates its
// responses. Never infer identity from another instance's name or a PID
// lookup. No terminate, kill or filesystem operation belongs in this loop.
async function waitForStart(handle, expected, clock = time, pid = handle?.pid) {
  if (!expected || typeof expected !== 'object' || !expected.challenge || !expected.identity ||
      !expected.binary || !expected.entry || !expected.library) return 'invalid'
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff || pid === process.pid) return 'invalid'
  const start = clock.now()
  let last = start
  for (let checks = 0; checks <= 200; checks++) {
    const state = inspectStart(handle, expected, pid)
    if (state === 'exited') return state
    const now = clock.now()
    if (!Number.isFinite(now) || now < last || now - start >= 20000 || checks === 200) return 'pending'
    if (state !== 'starting') return state
    last = now
    try { await clock.wait(Math.min(100, start + 20000 - now)) } catch { return 'pending' }
  }
  return 'pending'
}

module.exports = { waitForStart, inspectStart }
