'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')

// The hidden Home renderer runs muted. Observe its own loop players instead
// of opening extra copies of the sound files. Leave one-shot cues alone.
function observeMusic() {
  const audio = HTMLMediaElement.prototype
  const play = audio.play
  const pause = audio.pause
  const loops = new Set()
  const home = 'Audio/NightWindow.m4a'
  let theme, position
  let restarts = 0
  const errors = []
  audio.pause = function () {
    pause.call(this)
    if (this instanceof HTMLAudioElement && this.loop && this.getAttribute('src') === home) {
      loops.add(this)
      theme = this
      position = this.currentTime
    }
  }
  audio.play = function () {
    if (this instanceof HTMLAudioElement && this.loop) {
      for (const other of loops) {
        if (!other.paused) errors.push('Overlapping music')
      }
      loops.add(this)
      if (this.getAttribute('src') === home && theme) {
        if (this !== theme || this.currentTime !== position) errors.push('Home position changed')
        restarts++
      }
    }
    return play.call(this)
  }
  window.musicCheck = {
    ready() {
      const players = [...loops].filter(element => !element.paused)
      if (!this.expected) return players.length === 0 &&
        [...loops].every(element => element === theme || !element.hasAttribute('src'))
      const [song] = players
      return players.length === 1 && song.getAttribute('src') === this.expected &&
        song.loop && !song.muted && song.volume > 0 && song.currentTime > 0 && song.readyState >= 2
    },
    duration() {
      return [...loops].find(element => !element.paused).duration
    },
    finish() {
      audio.play = play
      audio.pause = pause
      delete window.musicCheck
      for (const song of loops) {
        if (song !== theme && song.hasAttribute('src')) errors.push('Old shop track retained')
      }
      return { errors, restarts }
    }
  }
}

async function checkTrack(contents, source) {
  await read(contents, function expectTrack(src) { musicCheck.expected = src }, source)
  await until(contents, function musicChanged() { return musicCheck.ready() })
  if (source) {
    const duration = await read(contents, function length() { return musicCheck.duration() })
    assert.ok(duration > 0 && Number.isFinite(duration))
    if (source.startsWith('music/')) assert.ok(duration <= 180)
  }
}

async function verifyMusic(contents, themed, browse) {
  await read(contents, observeMusic)
  const home = themed ? 'Audio/NightWindow.m4a' : null
  let shops, trace
  try {
    shops = await browse(track => checkTrack(contents, track), home)
    await checkTrack(contents, home)
  } finally {
    trace = await read(contents, function finish() { return musicCheck.finish() })
  }
  assert.deepEqual(trace.errors, [])
  if (themed) assert.ok(trace.restarts >= (shops.catalog ? 2 : 1))
  return { shops, music: themed ? trace.restarts > 0 : null }
}

module.exports = { verifyMusic }
