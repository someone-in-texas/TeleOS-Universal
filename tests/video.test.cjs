'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { seekPoints, seek } = require('../src/checks/video.cjs')

const red = [253, 0, 1, 255]
const green = [3, 252, 0, 255]
const blue = [0, 1, 252, 255]
const frame = (time, rgba) => ({ time, rgba })

test('WEB-09 target the observed MP4 colors even when a delayed first phase occupies most of the clip', () => {
  const frames = [frame(0, red), frame(1.5, red), frame(2, green), frame(2.5, green), frame(2.75, blue)]
  const [r, g, b] = seekPoints({ frames, duration: 3 })
  assert.deepEqual([r, g], [.75, 2.25])
  assert.ok(b > 2.75 && b < 3)
})

test('WEB-09 fail if a color is missing, out of order, transparent or not solid', () => {
  for (const mid of [red, blue, [0, 255, 0, 0], [0, 255, 255, 255], [0, 200, 0, 255], [0, 0, 0, 255]]) {
    const frames = [frame(0, red), frame(1, mid), frame(2, blue)]
    assert.throws(() => seekPoints({ frames, duration: 3 }), /sequence/)
  }
  const frames = [frame(0, red), frame(1, green), frame(2, blue), frame(2.5, red)]
  assert.throws(() => seekPoints({ frames, duration: 3 }), /sequence/)
})

test('WEB-09 reject a non-monotonic or out of bounds presentation clock', () => {
  for (const time of [NaN, -1, 0, 2, 2.5, 3, Infinity]) {
    const frames = [frame(0, red), frame(time, green), frame(2, blue)]
    assert.throws(() => seekPoints({ frames, duration: 3 }), /timestamp/)
  }
})

test('WEB-09 sample the first presented frame after each paused seek, in either event order', async () => {
  const frames = [red, green, blue]
  const calls = []
  let last = 2, token = 0, ready, present
  const movie = {
    addEventListener(event, callback) { assert.equal(event, 'seeked'); ready = callback },
    removeEventListener(event, callback) {
      assert.equal(event, 'seeked')
      assert.equal(ready, callback)
      ready = null
    },
    requestVideoFrameCallback(callback) { present = callback; return ++token },
    cancelVideoFrameCallback(id) { assert.equal(id, token); present = null },
    set currentTime(index) {
      if (index === 2) present()
      else ready()
      setImmediate(() => {
        last = index
        if (index === 2) ready()
        else present()
      })
    },
    async play() { calls.push('play') }
  }
  const window = { movie, sample() { calls.push(last); return frames[last] } }
  // Match the test harness, which sends the function source to the renderer.
  const run = require('node:vm').runInNewContext('(' + seek.toString() + ')', { window })
  const pixels = await run([0, 2, 1])
  assert.deepEqual([...pixels], [red, blue, green])
  assert.deepEqual(calls, [0, 2, 1, 'play'])
  assert.equal(movie.loop, true)
  assert.equal(ready, null)
  assert.equal(present, null)
  assert.equal(movie.onerror, null)
})

test('WEB-09 a decoder error cancels the frame request without reading a stale pixel', async () => {
  let canceled, removed = false
  const movie = {
    addEventListener() {},
    removeEventListener() { removed = true },
    requestVideoFrameCallback() { return 12 },
    cancelVideoFrameCallback(id) { canceled = id },
    set currentTime(value) { this.onerror() }
  }
  const run = require('node:vm').runInNewContext('(' + seek.toString() + ')', { window: { movie } })
  await assert.rejects(run([1]), /Cannot seek/)
  assert.equal(canceled, 12)
  assert.equal(removed, true)
  assert.equal(movie.onerror, null)
})
