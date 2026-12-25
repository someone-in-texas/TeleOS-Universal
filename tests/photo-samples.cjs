'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { effects } = require('../src/photos/format.cjs')
const { render } = require('../src/photos/filters.cjs')

// Keep the same inputs for the portable renderer and the Mac comparison.
// The diagnostic accepts no paths and uses no photos from a library.
function image(width, height, color) {
  const rgba = Buffer.alloc(4 * width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      rgba[i + 3] = 255
      rgba.set(color(x, y), i)
    }
  }
  return { width, height, rgba }
}

function fixtures() {
  return [
    image(256, 256, x => [x, x, x]),
    image(256, 256, (x, y) => [17 * (x % 16), y & 240, 17 * ((x >> 4) ^ (y % 16))]),
    image(1021, 573, (x, y) => {
      const u = x / 1021, v = y / 573
      if (x % 127 < 8 || y % 61 < 4) return [255, 255, 255]
      if (x > 550 && x < 795 && y > 160 && y < 440) return [31, 60, 224]
      if (Math.hypot((x - 255) / 188, (y - 130) / 98) < 1) return [223, 15, 130]
      return [Math.round(128 + 58 * (Math.sin(12 * u + 15 * v) + Math.cos(3 * u - 6 * v))),
        Math.round(220 * v), Math.round(246 * u)]
    }),
    image(1441, 217, (x, y) => x % 73 === 0 || y === x % 217
      ? [255, 255, 255] : [x % 256, y, Math.floor(x / 6)])
  ]
}

function translucent() {
  return [
    image(256, 192, x => [255, 63, 143, x]),
    image(256, 176, (x, y) => [x, y, 240, [0, 32, 64, 127, 128, 192, 254, 255][x >> 5]]),
    image(321, 161, (x, y) => {
      const d = Math.hypot(x - 166, y - 81)
      if (d >= 70) return x > 160 ? [255, 255, 255, 0] : [0, 0, 0, 0]
      return [254, 50, 16, Math.min(255, Math.round((70 - d) / 8 * 255))]
    }),
    image(243, 255, (x, y) => x % 31 === 0 || y % 17 === 0 ? [255, 255, 25, 235] : [80, 30, 220, 0])
  ]
}

function digest(rgba) {
  return createHash('sha256').update(rgba).digest('hex')
}

function measure(source) {
  const { width, height, rgba } = source
  const original = digest(rgba)
  const hashes = {}
  for (const name of effects) {
    const frame = render(source, name)
    assert.equal(frame.width, width)
    assert.equal(frame.height, height)
    assert.equal(frame.rgba.length, width * height * 4)
    hashes[name] = digest(frame.rgba)
    assert.equal(digest(rgba), original, name + ' changed the input')
  }
  assert.equal(hashes.Original, original)
  return { width, height, hashes }
}

if (require.main === module) {
  if (process.argv.length !== 2) throw new Error('Use node tests/photo-samples.cjs without arguments')
  console.log(JSON.stringify({
    format: 1,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    opaque: fixtures().map(measure),
    translucent: translucent().map(measure)
  }, null, 2))
}

module.exports = { fixtures, translucent, measure }
