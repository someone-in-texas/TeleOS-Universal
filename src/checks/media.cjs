'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')

async function media(game) {
  const { contents } = game
  await read(contents, async function players() {
    // Two seconds of mono silence in a PCM WAVE container, generated in memory.
    const wave = new Uint8Array(44 + 32000)
    const view = new DataView(wave.buffer)
    const label = (offset, text) => wave.set(new TextEncoder().encode(text), offset)
    const word = (offset, n) => view.setUint16(offset, n, true)
    const dword = (offset, n) => view.setUint32(offset, n, true)
    label(0, 'RIFF')
    dword(4, wave.length - 8)
    label(8, 'WAVEfmt ')
    dword(16, 16)
    word(20, 1)
    word(22, 1)
    dword(24, 8000)
    dword(28, 16000)
    word(32, 2)
    word(34, 16)
    label(36, 'data')
    dword(40, 32000)
    const url = URL.createObjectURL(new Blob([wave], { type: 'audio/wav' }))
    const first = new Audio(url)
    const second = new Audio(url)
    first.loop = second.loop = true
    first.muted = second.muted = true
    const context = new AudioContext()
    window.soundCheck = { first, second, context, url }
    await Promise.all([first.play(), second.play(), context.resume()])
    second.pause()
  })
  await until(contents, function playing() {
    return soundCheck.first.currentTime > 0.03 && soundCheck.context.state === 'running'
  })
  await game.suspend()
  await until(contents, function stopped() {
    return soundCheck.first.paused && soundCheck.second.paused && soundCheck.context.state === 'suspended'
  })
  function time() { return [soundCheck.first.currentTime, soundCheck.context.currentTime] }
  const paused = await read(contents, time)
  await wait(120)
  assert.deepEqual(await read(contents, time), paused)
  await game.resume()
  await until(contents, function restarted() {
    return !soundCheck.first.paused && soundCheck.second.paused && soundCheck.context.state === 'running'
  })
  const decoded = await read(contents, async function decode() {
    const { context, first, second, url } = soundCheck
    first.pause()
    second.pause()
    URL.revokeObjectURL(url)
    if (TeleOS.id === 'teleos.comet-run') {
      const response = await fetch('./audio/meteor.mp3')
      const clip = await context.decodeAudioData(await response.arrayBuffer())
      await context.close()
      return clip.duration > 0 && clip.numberOfChannels > 0
    }
    await context.close()
    return null
  })
  assert.equal(decoded, game.metadata.id === 'teleos.comet-run' ? true : null)
  return { mediaClock: true, mp3Decoded: decoded }
}

module.exports = { media }
