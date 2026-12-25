'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')

// Run this same fixture in the game renderer and the standalone WebKit check.
// Loading a track on Home must not turn into an unexpected play on return.
async function installSounds() {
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
  const next = URL.createObjectURL(new Blob([wave], { type: 'audio/wav' }))
  const names = ['music', 'paused', 'handler', 'latePause', 'replace', 'reload', 'same', 'focus', 'idle']
  const clips = Object.fromEntries(names.map(name => [name, new Audio(url)]))
  for (const clip of Object.values(clips)) clip.loop = clip.muted = true
  await Promise.all(names.filter(name => name !== 'idle').map(name => clips[name].play()))
  clips.paused.pause()
  window.addEventListener('teleos:suspend', () => clips.handler.pause(), { once: true })
  // On return the bridge delivers focus and teleos:resume in the same task.
  function replaceOnReturn(event) {
    if (!event.isTrusted) clips.focus.src = url
  }
  window.addEventListener('focus', replaceOnReturn)
  window.soundCheck = {
    music: clips.music,
    state() { return [TeleOS.suspended, names.filter(name => !clips[name].paused)] },
    change() {
      clips.latePause.pause()
      clips.replace.src = next
      clips.reload.load()
      clips.same.src = url
      return Promise.all([clips.music, clips.replace, clips.idle].map(clip =>
        clip.play().then(() => 'played', error => error.name)))
    },
    stop() {
      window.removeEventListener('focus', replaceOnReturn)
      for (const clip of Object.values(clips)) clip.pause()
      URL.revokeObjectURL(url)
      URL.revokeObjectURL(next)
    }
  }
  return soundCheck.state()
}

function checkSounds(trace) {
  assert.deepEqual(trace, [
    [false, ['music', 'handler', 'latePause', 'replace', 'reload', 'same', 'focus']],
    [true, []],
    ['NotAllowedError', 'NotAllowedError', 'NotAllowedError'],
    [true, []],
    [false, ['music', 'latePause']]
  ])
}

async function media(game) {
  const { contents } = game
  const trace = [await read(contents, installSounds)]
  const state = () => read(contents, function tracks() { return soundCheck.state() })
  await read(contents, async function engine() {
    const context = soundCheck.context = new AudioContext()
    await context.resume()
  })
  await until(contents, function playing() {
    return soundCheck.music.currentTime > 0.03 && soundCheck.context.state === 'running'
  })
  await game.suspend()
  await until(contents, function stopped() {
    return soundCheck.music.paused && soundCheck.context.state === 'suspended'
  })
  trace.push(await state())
  function time() { return [soundCheck.music.currentTime, soundCheck.context.currentTime] }
  const paused = await read(contents, time)
  trace.push(await read(contents, function change() { return soundCheck.change() }))
  await wait(120)
  assert.deepEqual(await read(contents, time), paused)
  trace.push(await state())
  await game.resume()
  await until(contents, function restarted() {
    return !soundCheck.music.paused && soundCheck.context.state === 'running'
  })
  trace.push(await state())
  checkSounds(trace)
  const decoded = await read(contents, async function decode() {
    const { context } = soundCheck
    soundCheck.stop()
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

module.exports = { media, installSounds, checkSounds }
