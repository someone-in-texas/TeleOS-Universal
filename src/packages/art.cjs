'use strict'
const { crc32 } = require('node:zlib')
const { check } = require('./xml.cjs')

const png = Buffer.from('89504e470d0a1a0a', 'hex')

// Preflight the container before charging any image to the catalog. Only
// digest-checked media goes to Chromium for actual pixel decoding.
function pngSize(bytes) {
  let size, data = false
  for (let i = 8, chunks = 0; i < bytes.length;) {
    check(++chunks <= 4096 && i + 12 <= bytes.length)
    const length = bytes.readUInt32BE(i)
    const type = bytes.toString('latin1', i + 4, i + 8)
    const end = i + 8 + length
    check(end + 4 <= bytes.length && bytes.readUInt32BE(end) === crc32(bytes.subarray(i + 4, end)))
    if (type === 'IHDR') {
      check(i === 8 && length === 13)
      size = [bytes.readUInt32BE(i + 8), bytes.readUInt32BE(i + 12)]
    }
    check(size && !['acTL', 'fcTL', 'fdAT'].includes(type))
    if (type === 'IDAT' && length) data = true
    if (type === 'IEND') {
      check(data && !length && end + 4 === bytes.length)
      return size
    }
    i = end + 4
  }
}

function jpegSize(bytes) {
  check(bytes.readUInt16BE(bytes.length - 2) === 0xffd9)
  const components = new Set()
  let size
  for (let i = 2, segments = 0; i < bytes.length - 2;) {
    check(++segments <= 4096 && bytes[i] === 255)
    while (bytes[i] === 255) i++
    const marker = bytes[i++]
    check(marker && i + 2 <= bytes.length)
    const length = bytes.readUInt16BE(i)
    check(length >= 2 && i + length <= bytes.length - 2)
    if (marker >= 0xc0 && marker <= 0xc2) {
      check(!size && length >= 11 && length === 8 + 3 * bytes[i + 7])
      check(bytes[i + 2] === 8 || (marker !== 0xc0 && bytes[i + 2] === 12))
      for (let entry = i + 8; entry < i + length; entry += 3) {
        const id = bytes[entry], horizontal = bytes[entry + 1] >>> 4, vertical = bytes[entry + 1] & 15
        check(!components.has(id) && horizontal >= 1 && horizontal <= 4 && vertical >= 1 && vertical <= 4 &&
          bytes[entry + 2] <= 3)
        components.add(id)
      }
      size = [bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3)]
    }
    if (marker === 0xda) {
      check(length >= 8 && i + length < bytes.length - 2)
      const count = bytes[i + 2]
      check(count <= 4 && length === 6 + 2 * count)
      for (let j = 0; j < count; j++) {
        const choice = bytes[i + 4 + j * 2]
        check(components.delete(bytes[i + 3 + j * 2]) && !(choice & 0xcc))
      }
      return size
    }
    i += length
  }
}

function webpSize(bytes) {
  check(bytes.readUInt32LE(4) + 8 === bytes.length && bytes.toString('latin1', 8, 12) === 'WEBP')
  let size, canvas
  for (let i = 12, chunks = 0; i < bytes.length;) {
    check(++chunks <= 4096 && i + 8 <= bytes.length)
    const type = bytes.toString('latin1', i, i + 4)
    const length = bytes.readUInt32LE(i + 4)
    const p = i + 8
    const next = p + length + (length % 2)
    check(next <= bytes.length && type !== 'ANIM' && type !== 'ANMF')
    if (type === 'VP8X') {
      check(i === 12 && length === 10 && !(bytes[p] & 2))
      canvas = [bytes.readUIntLE(p + 4, 3) + 1, bytes.readUIntLE(p + 7, 3) + 1]
    } else if (type === 'VP8 ') {
      check(!size && length >= 10 && !(bytes[p] & 1) && bytes.readUIntBE(p + 3, 3) === 0x9d012a)
      size = [bytes.readUInt16LE(p + 6) & 16383, bytes.readUInt16LE(p + 8) & 16383]
    } else if (type === 'VP8L') {
      check(!size && length >= 5 && bytes[p] === 0x2f)
      const word = bytes.readUInt32LE(p + 1)
      check((word >>> 29) === 0)
      size = [(word & 16383) + 1, ((word >>> 14) & 16383) + 1]
    }
    i = next
  }
  if (canvas) check(size && size[0] === canvas[0] && size[1] === canvas[1])
  return size
}

function artInfo(bytes, filename, shop = true) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 12 && bytes.length <= (shop ? 4 : 5) * 1024 ** 2)
  let format, size
  if (bytes.subarray(0, 8).equals(png)) {
    format = 'png'
    size = pngSize(bytes)
  } else if (bytes.readUInt16BE(0) === 0xffd8) {
    format = 'jpg'
    size = jpegSize(bytes)
  } else if (bytes.toString('latin1', 0, 4) === 'RIFF') {
    format = 'webp'
    size = webpSize(bytes)
  }
  check(size && size.every(n => n >= 1 && n <= 4096), 'Invalid package artwork')
  if (filename !== undefined) {
    const ext = filename.split('.').pop().toLowerCase()
    check(ext === format || (ext === 'jpeg' && format === 'jpg'), 'Artwork type does not match its extension')
  }
  const [width, height] = size
  check(!shop || width * height <= 8294400, 'Shop image is too large')
  return { width, height, format }
}

module.exports = { artInfo }
