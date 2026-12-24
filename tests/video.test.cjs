'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { seekPoints } = require('../src/checks/video.cjs')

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
