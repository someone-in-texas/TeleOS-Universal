'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')
const { grant } = require('../runtime/assets.cjs')

// Produce a tiny test signal in memory without requiring an encoder on
// the developer's PATH or adding any recorded media to the repository.
async function record() {
  const mimeType = 'video/mp4; codecs="avc1.42E01E"'
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 96
  if (!window.MediaRecorder?.isTypeSupported(mimeType) || !canvas.captureStream ||
      !document.createElement('video').canPlayType(mimeType)) return null
  const painter = canvas.getContext('2d')
  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0]
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 400000, videoKeyFrameIntervalCount: 2 })
  const chunks = []
  const done = new Promise((resolve, reject) => {
    recorder.onstop = resolve
    recorder.onerror = () => reject(Error('Video recording failed'))
    recorder.ondataavailable = event => chunks.push(event.data)
  })
  try {
    recorder.start()
    for (const color of ['red', 'lime', 'blue']) {
      painter.fillStyle = color
      painter.fillRect(0, 0, 160, 96)
      for (let step = 0; step < 6; step++) {
        painter.fillStyle = '#111'
        painter.fillRect(16 + step * 12, 5, 5, 6)
        track.requestFrame()
        await new Promise(resolve => setTimeout(resolve, 60))
      }
    }
    recorder.stop()
    await done
    const bytes = new Blob(chunks, { type: mimeType })
    if (!bytes.size || bytes.size > 1024 * 1024) throw Error('Invalid video fixture')
    return new Uint8Array(await bytes.arrayBuffer())
  } finally { track.stop() }
}

async function seek() {
  const partial = await fetch('test.mp4', { headers: { Range: 'bytes=4-7' } })
  if (partial.status !== 206 || partial.headers.get('Content-Type') !== 'video/mp4' ||
      await partial.text() !== 'ftyp') throw Error('Video range unavailable')
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 96
  const painter = canvas.getContext('2d')
  const ready = type => new Promise((resolve, reject) => {
    video.addEventListener(type, resolve, { once: true })
    video.onerror = () => reject(Error('Cannot decode the test video'))
  })
  video.muted = true
  video.preload = 'auto'
  document.body.append(video)
  const loaded = ready('loadeddata')
  video.src = 'test.mp4'
  await loaded
  if (!(video.duration > 0) || !Number.isFinite(video.duration) ||
      video.videoWidth !== 160 || video.videoHeight !== 96 || !video.seekable.length) {
    throw Error('The video track is unavailable or has no seekable timeline')
  }
  const channels = []
  for (const fraction of [.83, .5, .17]) {
    const finished = ready('seeked')
    video.currentTime = video.duration * fraction
    await finished
    painter.clearRect(0, 0, 160, 96)
    painter.drawImage(video, 0, 0)
    const [r, g, b, alpha] = painter.getImageData(80, 48, 1, 1).data
    if (alpha !== 255) throw Error('No decoded pixels after video seek')
    channels.push([r, g, b])
  }
  video.loop = true
  window.movie = video
  await video.play()
  return channels
}

async function video(window, open, bytes) {
  if (!bytes) return { mp4: 'unavailable' }
  assert.ok(bytes instanceof Uint8Array && bytes.length <= 1024 * 1024)
  const metadata = { id: 'example.media', entry: 'index.html', maxPlayers: 1, managed: true }
  const original = grant(metadata, new Map([
    ['index.html', Buffer.from('<!doctype html><title>Media</title><body></body>')],
    ['test.mp4', Buffer.from(bytes)]
  ]))
  const requests = []
  const access = { ...original, serve(request) {
    const response = original.serve(request)
    if (original.lookup(request.url) === 'test.mp4') requests.push(response.status)
    return response
  } }
  const { contents, game, close } = open(window, { metadata, access })
  try {
    await game.load()
    const pixels = await read(contents, seek)
    assert.equal(pixels.length, 3)
    pixels.forEach((rgb, index) => assert.ok(rgb.every((value, i) => i === 2 - index ? value > 200 : value < 55),
      'Unexpected decoded frame after seek ' + (index + 1)))
    assert.equal(requests.shift(), 206)
    assert.ok(requests.length && requests.every(code => code === 200 || code === 206))
    await game.suspend()
    assert.equal(await read(contents, function paused() { return movie.paused }), true)
    await game.resume()
    await until(contents, function playing() { return !movie.paused })
    return { mp4: 'pixels verified', seeks: 3, mediaRange: requests.includes(206), resume: true }
  } finally { await close() }
}

module.exports = { record, video }
