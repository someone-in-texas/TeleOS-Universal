'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')

// Advance just the Home renderer's audio clock. No sound devices or files.
function fixture() {
  const players = new Map(), timers = new Set(), plays = []
  class Audio {
    constructor(file) {
      this.file = file
      players.set(file, this)
      this.paused = true
    }
    async play() { this.paused = false; plays.push(this.file) }
    pause() { this.paused = true }
    removeAttribute(name) { assert.equal(name, 'src'); this.cleared = true }
    load() { assert.ok(this.cleared && this.paused); this.released = true }
  }
  let time = 0
  function advance(ms) {
    const end = time + ms
    while (time < end) {
      time += 20
      for (const callback of [...timers]) callback()
    }
  }
  const host = {
    Audio, performance: { now: () => time },
    setInterval(fn, step) { assert.equal(step, 20); timers.add(fn); return fn },
    clearInterval(fn) { timers.delete(fn) }
  }
  const source = fs.readFileSync(path.join(__dirname, '../src/console/ui/sound.js'), 'utf8')
  const update = vm.runInNewContext(source + '\nmenuAudio()', host)
  const view = { theme: true, phase: 'home', foreground: true, settings: { chimes: true, music: 2 } }
  const play = (state = {}, cue) => update({ ...view, ...state }, cue)
  return { advance, players, plays, play, timers }
}

test('MENU-08 coalesce rapid shop destinations and silence a shop without a selected track', () => {
  const { advance, players, plays, play, timers } = fixture()
  const shop = shopMusic => play({ browsing: true, shopMusic })
  const home = 'Audio/NightWindow.m4a'
  play()
  const music = players.get(home)
  assert.equal(music.loop, true)
  assert.equal(music.volume, 0)
  advance(760)
  assert.equal(music.volume, .15)
  shop('first')
  advance(120)
  assert.ok(music.volume < .15 && music.volume > 0)
  shop('last')
  advance(60)
  assert.equal(music.volume, 0)
  assert.deepEqual(plays, [home])
  assert.ok(!players.has('first') && !players.has('last'))
  advance(20)
  assert.deepEqual(plays, [home, 'last'])
  advance(800)
  assert.equal(music.paused, true)
  assert.equal(music.volume, 0)
  assert.equal(players.get('last').volume, .15)
  shop('last')
  assert.equal(timers.size, 0)
  shop(null)
  advance(200)
  assert.ok(players.get('last').paused)
  assert.ok(players.get('last').released)
  assert.equal(timers.size, 0)
  assert.deepEqual(plays, [home, 'last'])
  play()
  advance(760)
  shop('first')
  advance(40)
  play()
  advance(800)
  assert.equal(music.volume, .15)
  assert.deepEqual(plays, [home, 'last', home])
})

test('MENU-08 retain Home position, compare shop content and release the old track on a switch', () => {
  const { play, advance, players, plays } = fixture()
  const shop = shopMusic => play({ browsing: true, shopMusic })
  play()
  const home = players.get(plays[0])
  home.currentTime = 14.2
  shop('a')
  advance(200)
  const first = players.get('a')
  first.currentTime = 18
  shop('a')
  advance(800)
  assert.equal(first.currentTime, 18)
  assert.equal(plays.length, 2)
  shop('b')
  advance(180)
  shop('c')
  assert.equal(first.volume, 0)
  assert.ok(!players.has('b'))
  advance(20)
  assert.ok(first.released)
  const third = players.get('c')
  assert.equal(third.volume, 0)
  shop('a')
  advance(200)
  assert.ok(third.released)
  assert.notEqual(players.get('a'), first)
  play()
  advance(200)
  assert.equal(home.currentTime, 14.2)
  assert.ok(!home.released)
  assert.deepEqual(plays, [home.file, 'a', 'c', 'a', home.file])
})

test('MENU-08 a suspended shop releases its player immediately without loading the next track', () => {
  const { play, advance, players, plays, timers } = fixture()
  play({ browsing: true, shopMusic: 'shop' })
  advance(800)
  play({ browsing: true, shopMusic: 'next' })
  advance(180)
  play({ phase: 'playing' })
  assert.ok(players.get('shop').released && !players.has('next'))
  assert.equal(timers.size, 0)
  advance(800)
  assert.deepEqual(plays, ['shop'])
})

test('MENU-08 gameplay, global mute and lost focus cancel pending fades synchronously', () => {
  for (const state of [{ phase: 'playing' }, { phase: 'stopping' }, { foreground: false },
    { settings: { chimes: true, music: 0 } }]) {
    const { play, advance, players, plays, timers } = fixture()
    play()
    advance(700)
    play({ browsing: true, shopMusic: 'shop' })
    advance(80)
    play(state)
    const music = players.get(plays[0])
    assert.equal(music.paused, true)
    assert.equal(music.volume, 0)
    advance(1200)
    assert.equal(timers.size, 0)
    assert.equal(plays.length, 1)
  }
})

test('MENU-08 cues have their own switch and volume', () => {
  const { play, plays, players } = fixture()
  for (const name of ['move', 'select', 'home', 'back', 'launch', 'capture']) {
    play({ settings: { chimes: true, music: 0 } }, name)
    const sound = players.get('Audio/' + name + '.m4a')
    assert.equal(sound.volume, name === 'move' ? .23 : .39)
    assert.equal(sound.currentTime, 0)
  }
  play({ settings: { chimes: false, music: 0 } }, 'move')
  play({ foreground: false }, 'move')
  play({ theme: false }, 'move')
  assert.equal(plays.length, 6)
})
