'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { grant } = require('../runtime/assets.cjs')
const { read } = require('./renderer.cjs')

const workerSource = `
  self.onmessage = ({ data }) => {
    const first = performance.now()
    setTimeout(() => postMessage([data, performance.now() > first,
      typeof TeleOS, typeof __teleos, typeof require, typeof process]), 50)
  }
`

function fixture(managed) {
  const id = managed ? 'example.managed' : 'example.cooperative'
  const metadata = { id, managed, version: '1', entry: 'index.html', maxPlayers: 1 }
  const files = new Map([
    [metadata.entry, Buffer.from('<!doctype html><main>Scheduling</main>')],
    ['clock.js', Buffer.from(workerSource)]
  ])
  return { metadata, access: grant(metadata, files), files }
}

// Both engines run this function in the page. No sleeps in the host and no
// assumptions about which of two independent clocks will be faster.
async function observe(managed, source) {
  const events = [], canceled = [], frames = [], intervals = []
  for (const name of ['blur', 'teleos:suspend', 'focus', 'teleos:resume']) {
    addEventListener(name, event => { if (!event.isTrusted) events.push([name, TeleOS.suspended]) })
  }
  const blob = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const workers = []
  const reply = (worker, phase) => new Promise((resolve, reject) => {
    worker.onmessage = event => resolve(event.data)
    worker.onerror = () => reject(new Error('Worker failed ' + phase))
    worker.postMessage(phase)
  })
  try {
    workers.push(new Worker('clock.js'))
    workers.push(new Worker(blob))
    const canceledFrame = requestAnimationFrame(() => canceled.push('before'))
    const canceledInterval = setInterval(() => canceled.push('interval'), 1)
    const canceledTimeout = setTimeout(() => canceled.push('timeout'), 0)
    const finished = new Promise(resolve => {
      requestAnimationFrame(first => {
        frames.push(['first', TeleOS.suspended])
        cancelAnimationFrame(later)
        requestAnimationFrame(next => {
          frames.push(['nested', TeleOS.suspended, next > first])
          resolve()
        })
      })
      const later = requestAnimationFrame(() => canceled.push('sibling'))
    })

    __teleos.suspend()
    __teleos.suspend()
    const frozen = performance.now()
    cancelAnimationFrame(canceledFrame)
    clearTimeout(canceledInterval)
    clearInterval(canceledTimeout)
    cancelAnimationFrame(requestAnimationFrame(() => canceled.push('during')))
    clearInterval(setInterval(() => canceled.push('paused interval'), 0))
    requestAnimationFrame(() => frames.push(['second', TeleOS.suspended]))
    const timer = new Promise(resolve => {
      const id = setInterval(value => {
        clearTimeout(id)
        intervals.push([value, TeleOS.suspended])
        resolve()
      }, 1, 'self')
    })
    const timeout = new Promise(resolve => setTimeout(() => resolve(TeleOS.suspended), 5))
    const pending = Promise.resolve().then(() => TeleOS.suspended)
    const running = await Promise.all(workers.map((worker, index) => reply(worker, 'paused-' + index)))
    // A hidden WKWebView has no compositor frames. Its test driver advances
    // a synthetic frame queue. Chromium uses offscreen compositor callbacks.
    const advance = () => {
      if (window.driveFrames) {
        window.driveFrames()
        window.driveFrames()
      }
    }
    advance()
    if (!managed) await Promise.all([finished, timer, timeout])
    const paused = [TeleOS.suspended, performance.now() === frozen, await pending, frames.length, intervals.length]
    const neutral = [null, null, null, null]
    __teleos.resume(neutral)
    __teleos.resume(neutral)
    advance()
    await Promise.all([finished, timer])
    const deadline = await timeout
    const resumed = await Promise.all(workers.map((worker, index) => reply(worker, 'resumed-' + index)))
    return { events, paused, running, frames, intervals, deadline, canceled, resumed, active: !TeleOS.suspended }
  } finally {
    for (const worker of workers) worker.terminate()
    URL.revokeObjectURL(blob)
  }
}

function expected(managed) {
  const during = !managed
  const replies = phase => [0, 1].map(index => [phase + '-' + index, true,
    'undefined', 'undefined', 'undefined', 'undefined'])
  return {
    events: [['blur', true], ['teleos:suspend', true], ['focus', false], ['teleos:resume', false]],
    paused: [true, managed, true, managed ? 0 : 3, managed ? 0 : 1],
    running: replies('paused'),
    frames: [['first', during], ['second', during], ['nested', during, true]],
    intervals: [['self', during]], deadline: during, canceled: [],
    resumed: replies('resumed'), active: true
  }
}

const digest = trace => createHash('sha256').update(JSON.stringify(Object.entries(trace).sort())).digest('hex')
const expectedSchedules = Object.freeze([true, false].map(mode => digest(expected(mode))))

function verifiedSchedules(values) {
  return Array.isArray(values) && values.length === expectedSchedules.length &&
    expectedSchedules.every((value, i) => values[i] === value)
}

function check(managed, trace) {
  assert.deepEqual(trace, expected(managed))
  return digest(trace)
}

async function scheduling(window, open) {
  const traces = []
  for (const managed of [true, false]) {
    const { metadata, access } = fixture(managed)
    const { game, contents, close } = open(window, { metadata, access })
    try {
      await game.load()
      traces.push(check(managed, await read(contents, observe, managed, workerSource)))
    } finally {
      await close()
    }
  }
  return traces
}

module.exports = { scheduling, fixture, workerSource, observe, check, expectedSchedules, verifiedSchedules }
