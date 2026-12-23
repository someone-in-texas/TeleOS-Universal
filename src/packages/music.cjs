'use strict'
const { check } = require('./xml.cjs')

function info(format, channels, rate, samples) {
  check(channels >= 1 && channels <= 2 && rate >= 8000 && rate <= 96000 &&
    Number.isInteger(samples) && samples > 0 && samples <= 180 * rate, 'Invalid shop music format or duration')
  return { format, channels, rate, samples }
}

function wave(bytes) {
  check(bytes.length >= 44 && bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString('latin1', 8, 12) === 'WAVE')
  let format, frames
  for (let i = 12, chunks = 0; i < bytes.length;) {
    check(++chunks <= 4096 && i + 8 <= bytes.length)
    const type = bytes.toString('latin1', i, i + 4)
    const size = bytes.readUInt32LE(i + 4)
    const p = i + 8
    i = p + size + size % 2
    check(i <= bytes.length)
    if (type === 'fmt ') {
      check(!format && (size === 16 || (size === 18 && !bytes.readUInt16LE(p + 16))) && bytes.readUInt16LE(p) === 1)
      const channels = bytes.readUInt16LE(p + 2), rate = bytes.readUInt32LE(p + 4)
      const stride = bytes.readUInt16LE(p + 12), bits = bytes.readUInt16LE(p + 14)
      check([8, 16, 24, 32].includes(bits) && stride === channels * (bits / 8) && bytes.readUInt32LE(p + 8) === rate * stride)
      format = { channels, rate, stride }
    } else if (type === 'data') {
      check(format && frames === undefined && size && size % format.stride === 0)
      frames = size / format.stride
    }
  }
  check(format && frames)
  return info('wav', format.channels, format.rate, frames)
}

// Skip only a bounded leading ID3v2 tag. Metadata stays opaque.
function audioStart(bytes) {
  if (bytes.toString('latin1', 0, 3) !== 'ID3') return 0
  const version = bytes[3]
  check(bytes.length >= 10 && [2, 3, 4].includes(version) && bytes[4] !== 255 &&
    !(bytes[5] & (255 >>> version)))
  let size = 0
  for (const byte of bytes.subarray(6, 10)) {
    check(byte < 128)
    size = size * 128 + byte
  }
  const end = 10 + size
  if (!(bytes[5] & 16)) return end
  check(bytes.toString('latin1', end, end + 3) === '3DI' && bytes.subarray(end + 3, end + 10).equals(bytes.subarray(3, 10)))
  return end + 10
}

const layer3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const lowRate = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

function mp3(bytes) {
  let pos = audioStart(bytes), end = bytes.length
  if (end >= 128 && bytes.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128
  let channels, rate, samples = 0
  while (pos < end) {
    check(pos + 4 <= end)
    const header = bytes[pos + 1], values = bytes[pos + 2], mode = bytes[pos + 3]
    const version = (header >>> 3) & 3
    check(bytes[pos] === 255 && (header & 0xe6) === 0xe2 && version !== 1 && (mode & 3) !== 2)
    const kbps = (version === 3 ? layer3 : lowRate)[values >>> 4]
    const hz = [44100, 48000, 32000][(values >>> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4)
    const count = (mode >>> 6) === 3 ? 1 : 2
    channels ??= count
    rate ??= hz
    check(kbps && channels === count && rate === hz)
    const length = version === 3 ? 1152 : 576
    pos += Math.floor(length * kbps * 125 / hz) + ((values >>> 1) & 1)
    samples += length
    check(pos <= end && samples <= 180 * rate)
  }
  return info('mp3', channels, rate, samples)
}

// Bound work before the trusted host ever submits a reviewed track to a
// decoder. A packet count cannot establish that all samples will decode.
function musicInfo(bytes, filename) {
  check(Buffer.isBuffer(bytes) && bytes.length && bytes.length <= 12 * 1024 ** 2)
  if (/\.wav$/i.test(filename)) return wave(bytes)
  check(/\.mp3$/i.test(filename))
  return mp3(bytes)
}

module.exports = { musicInfo }
