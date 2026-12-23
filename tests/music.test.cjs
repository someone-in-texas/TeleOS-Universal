'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { musicInfo } = require('../src/packages/music.cjs')

function wave(samples, channels = 1, rate = 8000, bits = 16) {
  const stride = channels * bits / 8
  const bytes = Buffer.alloc(44 + samples * stride)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(channels, 22)
  bytes.writeUInt32LE(rate, 24)
  bytes.writeUInt32LE(rate * stride, 28)
  bytes.writeUInt16LE(stride, 32)
  bytes.writeUInt16LE(bits, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples * stride, 40)
  return bytes
}

function frame(hex = 'fffb9000', size = 417) {
  const bytes = Buffer.alloc(size)
  bytes.write(hex, 'hex')
  return bytes
}

function changed(bytes, at, value) {
  const out = Buffer.from(bytes)
  out[at] = value
  return out
}

test('SHOP-03 count PCM frames independently of channels and check the full RIFF container', () => {
  const seconds = 180
  const bytes = wave(seconds * 8000)
  assert.deepEqual(musicInfo(bytes, 'music.WAV'), { format: 'wav', rate: 8000, samples: seconds * 8000, channels: 1 })
  const stereo = wave(128, 2, 96000, 24)
  assert.equal(musicInfo(stereo, 'stereo.wav').samples, 128)
  for (const bad of [wave(1, 3), wave(1, 1, 7999), wave(1, 1, 96001), wave(2, 1, 44100, 40),
    wave(0), wave(180 * 8000 + 1), stereo.subarray(0, 44), changed(stereo, 20, 3),
    changed(stereo, 32, 2), changed(stereo, 28, 1), changed(stereo, 40, 9), changed(stereo, 36, 0),
    changed(stereo, 12, 0), changed(stereo, 16, 255), changed(stereo, 8, 0)]) {
    assert.throws(() => musicInfo(bad, 'sound.wav'))
  }
  assert.throws(() => musicInfo(stereo, 'sound.mp3'))
  assert.throws(() => musicInfo(Buffer.alloc(12 * 1024 ** 2 + 1), 'sound.wav'))
})

test('SHOP-03 bound Layer III duration by walking whole packets, including changes in bitrate and padding', () => {
  const audio = Buffer.concat([frame(), frame('fffba200', 523), frame('fffb9200', 418)])
  const intro = Buffer.from('49443304001000000002000033444904001000000002', 'hex')
  const outro = Buffer.alloc(128)
  outro.write('TAG')
  assert.deepEqual(musicInfo(Buffer.concat([intro, audio, outro]), 'music.MP3'),
    { format: 'mp3', channels: 2, rate: 44100, samples: 3456 })
  const small = frame('ffe318c0', 72)
  const full = Buffer.alloc(2500 * small.length, small)
  assert.deepEqual(musicInfo(full, 'music.mp3'), { format: 'mp3', channels: 1, rate: 8000, samples: 1440000 })
  assert.equal(musicInfo(frame('fff31000', 26), 'tiny.mp3').rate, 22050)
  for (const bad of [Buffer.alloc(0), intro, outro, changed(intro, 5, 1), changed(intro, 6, 128),
    Buffer.concat([changed(intro, 12, 0), audio]), Buffer.concat([full, small]), Buffer.concat([audio, small]),
    audio.subarray(0, -1), changed(audio, 417, 127), changed(audio, 420, 192), changed(audio, 3, 2),
    frame('fffb0000'), frame('fffbfc00'), frame('ffeb9000'), frame('fffd9000'), frame('fffb9c00')]) {
    assert.throws(() => musicInfo(bad, 'song.mp3'))
  }
  assert.throws(() => musicInfo(audio, 'song.m4a'))
})
