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
  const engines = Array.from({ length: 5 }, () => new AudioContext())
  const [context, prior, handler, late, closing] = engines
  await Promise.all(engines.map(engine => engine.resume()))
  await prior.suspend()
  let retries = 0
  context.onstatechange = () => {
    // Game code sometimes tries to recover automatically from a pause.
    if (TeleOS.suspended && context.state === 'suspended' && retries++ === 0) {
      context.resume().catch(() => {})
    }
  }
  window.addEventListener('teleos:suspend', () => {
    clips.handler.pause()
    if (handler.state === 'running') handler.suspend().catch(() => {})
  }, { once: true })
  let focus = null
  // On return the bridge delivers focus and teleos:resume in the same task.
  function replaceOnReturn(event) {
    if (event.isTrusted) return
    focus = [clips.music.paused, context.state === 'suspended', handler.state]
    clips.focus.src = url
  }
  window.addEventListener('focus', replaceOnReturn)
  window.soundCheck = {
    music: clips.music,
    context,
    settled() {
      return TeleOS.suspended
        ? engines.every(engine => ['interrupted', 'closed'].includes(engine.state))
        : context.state === 'running' && engines.every(engine => engine.state !== 'interrupted')
    },
    state() {
      const playing = names.filter(name => !clips[name].paused)
      return [TeleOS.suspended, playing, engines.map(engine => engine.state), retries, focus]
    },
    async change() {
      if (late.state !== 'suspended') late.suspend().catch(() => {})
      await closing.close()
      clips.latePause.pause()
      clips.replace.src = next
      clips.reload.load()
      clips.same.src = url
      return Promise.all([clips.music, clips.replace, clips.idle].map(clip =>
        clip.play().then(() => 'played', error => error.name)))
    },
    async stop() {
      window.removeEventListener('focus', replaceOnReturn)
      context.onstatechange = null
      for (const clip of Object.values(clips)) clip.pause()
      URL.revokeObjectURL(url)
      URL.revokeObjectURL(next)
      await Promise.all(engines.filter(engine => engine.state !== 'closed').map(engine => engine.close()))
    }
  }
  return soundCheck.state()
}

function checkSounds(trace) {
  const playing = ['music', 'handler', 'latePause', 'replace', 'reload', 'same', 'focus']
  const held = Array(4).fill('interrupted')
  assert.deepEqual(trace, [
    [false, playing, ['running', 'suspended', 'running', 'running', 'running'], 0, null],
    [true, [], [...held, 'interrupted'], 0, null],
    ['NotAllowedError', 'NotAllowedError', 'NotAllowedError'],
    [true, [], [...held, 'closed'], 0, null],
    [false, ['music', 'latePause'], ['running', 'suspended', 'suspended', 'suspended', 'closed'],
      0, [false, false, 'suspended']]
  ])
}

async function media(game) {
  const { contents } = game
  const trace = [await read(contents, installSounds)]
  const state = () => read(contents, function tracks() { return soundCheck.state() })
  await until(contents, function playing() {
    return soundCheck.music.currentTime > 0.03 && soundCheck.context.state === 'running'
  })
  await game.suspend()
  assert.ok(contents.isAudioMuted())
  await until(contents, function stopped() {
    return soundCheck.music.paused && soundCheck.settled()
  })
  trace.push(await state())
  function time() { return [soundCheck.music.currentTime, soundCheck.context.currentTime] }
  const paused = await read(contents, time)
  trace.push(await read(contents, function change() { return soundCheck.change() }))
  await wait(120)
  assert.deepEqual(await read(contents, time), paused)
  trace.push(await state())
  await game.resume()
  assert.equal(contents.isAudioMuted(), false)
  await until(contents, function restarted() {
    return !soundCheck.music.paused && soundCheck.settled()
  })
  trace.push(await state())
  checkSounds(trace)
  const decoded = await read(contents, async function decode() {
    try {
      if (TeleOS.id !== 'teleos.comet-run') return null
      const response = await fetch('./audio/meteor.mp3')
      const clip = await soundCheck.context.decodeAudioData(await response.arrayBuffer())
      return clip.duration > 0 && clip.numberOfChannels > 0
    } finally {
      await soundCheck.stop()
    }
  })
  assert.equal(decoded, game.metadata.id === 'teleos.comet-run' ? true : null)
  return { mediaClock: true, mediaInterruption: true, mp3Decoded: decoded }
}

module.exports = { media, installSounds, checkSounds }
