'use strict'
const { inflateSync, deflateSync } = require('node:zlib')
const { check, dimensions, maxFile } = require('./format.cjs')
const { signature, chunk } = require('./png.cjs')

function paeth(a, b, c) {
  const x = Math.abs(b - c)
  const y = Math.abs(a - c)
  const z = Math.abs(a + b - 2 * c)
  return x <= y && x <= z ? a : y <= z ? b : c
}

// Only call on a frame checked by png.inspect. No color profiles, animated
// frames or extra chunks enter the display renderer. Keep decoding off its
// event loop and cap inflation at the precise raster size.
function decode({ width, height, channels, blocks }) {
  dimensions(width, height)
  check(channels === 3 || channels === 4)
  const stride = width * channels + 1
  const length = stride * height
  const packed = Buffer.concat(blocks)
  const { buffer: rows, engine } = inflateSync(packed, { maxOutputLength: length, info: true })
  check(engine.bytesWritten === packed.length && rows.length === length)
  const rgba = Buffer.allocUnsafe(width * height * 4)
  let dst = 0
  for (let y = 0; y < height; y++) {
    const start = y * stride
    const filter = rows[start]
    check(filter <= 4)
    for (let i = start + 1; i < start + stride; i++) {
      const left = i > start + channels ? rows[i - channels] : 0
      const above = y ? rows[i - stride] : 0
      const prior = y && i > start + channels ? rows[i - channels - stride] : 0
      if (filter === 1) rows[i] += left
      if (filter === 2) rows[i] += above
      if (filter === 3) rows[i] += (left + above) >> 1
      if (filter === 4) rows[i] += paeth(left, above, prior)
      rgba[dst++] = rows[i]
      if (channels === 3 && dst % 4 === 3) rgba[dst++] = 255
    }
  }
  return { width, height, rgba }
}

function encode({ width, height, rgba }) {
  dimensions(width, height)
  check(Buffer.isBuffer(rgba) && rgba.length === width * height * 4)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const stride = width * 4
  const scan = Buffer.allocUnsafe((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    let pos = y * (stride + 1)
    scan[pos++] = 1
    const row = y * stride
    for (let i = 0; i < stride; i++) scan[pos++] = rgba[row + i] - (i >= 4 ? rgba[row + i - 4] : 0)
  }
  const pixels = deflateSync(scan, { level: 4, maxOutputLength: maxFile })
  return Buffer.concat([signature, chunk('IHDR', header), chunk('sRGB', Buffer.from([0])),
    chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
}

function fit(image, bound) {
  const { width, height, rgba } = image
  const ratio = Math.max(width, height) / Math.min(4096, Math.max(32, bound))
  if (ratio <= 1) return image
  const w = Math.max(1, Math.round(width / ratio))
  const h = Math.max(1, Math.round(height / ratio))
  const out = Buffer.alloc(w * h * 4)
  // Average premultiplied colors so a transparent neighbor cannot tint
  // a fine line or text. Convert back to straight RGBA for the PNG.
  for (let y = 0; y < h; y++) {
    const top = Math.round(y * height / h)
    const bottom = Math.round((y + 1) * height / h)
    for (let x = 0; x < w; x++) {
      const left = Math.round(x * width / w)
      const right = Math.round((x + 1) * width / w)
      let r = 0, g = 0, b = 0, a = 0
      for (let j = top; j < bottom; j++) {
        for (let i = left; i < right; i++) {
          const k = (j * width + i) * 4
          const alpha = rgba[k + 3]
          r += rgba[k] * alpha
          g += rgba[k + 1] * alpha
          b += rgba[k + 2] * alpha
          a += alpha
        }
      }
      const count = (right - left) * (bottom - top)
      const k = (y * w + x) * 4
      out[k + 3] = Math.round(a / count)
      if (out[k + 3]) {
        out[k] = Math.round(r / a)
        out[k + 1] = Math.round(g / a)
        out[k + 2] = Math.round(b / a)
      }
    }
  }
  return { width: w, height: h, rgba: out }
}

module.exports = { decode, encode, fit }
