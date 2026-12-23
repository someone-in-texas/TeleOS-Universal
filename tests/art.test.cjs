'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { artInfo } = require('../src/packages/art.cjs')
const { encode } = require('../src/photos/pixels.cjs')
const { chunk } = require('../src/photos/png.cjs')

test('SHOP-03 PNG chunk bounds, integrity, still frames and file extensions', () => {
  const png = encode({ width: 3, height: 2, rgba: Buffer.alloc(24, 127) })
  assert.deepEqual(artInfo(png, 'cover.PNG'), { width: 3, height: 2, format: 'png' })
  const corrupt = Buffer.from(png)
  corrupt[25] ^= 1
  const animation = Buffer.concat([png.subarray(0, 33), chunk('acTL', Buffer.alloc(8)), png.subarray(33)])
  for (const bytes of [animation, corrupt, png.subarray(0, -1), Buffer.concat([png, png]), Buffer.alloc(5 * 1024 ** 2)]) {
    assert.throws(() => artInfo(bytes))
  }
  assert.throws(() => artInfo(png, 'cover.webp'))
})

// Minimal container headers for dimension tests only. Real decoding runs
// in the native console check over the pinned media.
function webp(...chunks) {
  const bytes = Buffer.concat([Buffer.from('RIFF....WEBP'), ...chunks])
  bytes.writeUInt32LE(bytes.length - 8, 4)
  return bytes
}
function riff(type, data) {
  const chunk = Buffer.alloc(8 + data.length + data.length % 2)
  chunk.write(type)
  chunk.writeUInt32LE(data.length, 4)
  data.copy(chunk, 8)
  return chunk
}
function lossless(width, height) {
  const bytes = Buffer.alloc(5)
  bytes[0] = 0x2f
  bytes.writeUInt32LE((height - 1) * 16384 + width - 1, 1)
  return riff('VP8L', bytes)
}

test('SHOP-03 WebP dimension budgets, canvas alignment, padding and animation', () => {
  const simple = riff('VP8 ', Buffer.from('0000009d012a10002000', 'hex'))
  const canvas = riff('VP8X', Buffer.from('000000000f00001f0000', 'hex'))
  const frame = lossless(16, 32)
  const animated = Buffer.from(canvas)
  animated[8] = 2
  for (const data of [webp(simple), webp(frame), webp(canvas, frame), webp(canvas, simple)]) {
    assert.deepEqual(artInfo(data), { width: 16, height: 32, format: 'webp' })
  }
  for (const data of [webp(canvas, lossless(1, 1)), webp(animated, frame), webp(frame, frame),
    webp(canvas), webp(frame).subarray(0, -1), webp(lossless(4097, 1)), webp(lossless(4096, 4096))]) {
    assert.throws(() => artInfo(data))
  }
  assert.equal(artInfo(webp(lossless(4096, 4096)), 'cover.webp', false).width, 4096)
  assert.equal(artInfo(webp(lossless(3840, 2160))).height, 2160)
})

test('SHOP-03 bound JPEG segments, scan and end markers', () => {
  const jpeg = Buffer.from('ffd8ffe1000300ffc2000b080014000a01011100ffda0008010100003f001bffd9', 'hex')
  assert.deepEqual(artInfo(jpeg, 'a.jpeg'), { width: 10, height: 20, format: 'jpg' })
  for (const index of [1, 5, 10, 11, 16, 17, 18, 19, 23, 24, 25, 26, jpeg.length - 1]) {
    const changed = Buffer.from(jpeg)
    changed[index] ^= 0xff
    assert.throws(() => artInfo(changed))
  }
})
