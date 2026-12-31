'use strict'
const assert = require('node:assert/strict')
const { openCartridge } = require('../runtime/cartridge.cjs')
const { pad } = require('./pads.cjs')
const { driverWait, read, until, retire } = require('./renderer.cjs')
const { open } = require('./documents.cjs')
const { completeTour, checkTour } = require('./comet-tour.cjs')
const { timing } = require('./timing.cjs')

function pixels() {
  const canvas = document.querySelector('canvas')
  const copy = document.createElement('canvas')
  copy.width = 64
  copy.height = 36
  const ctx = copy.getContext('2d')
  ctx.drawImage(canvas, 0, 0, copy.width, copy.height)
  const result = ctx.getImageData(0, 0, copy.width, copy.height)
  return new Set(new Uint32Array(result.data.buffer)).size > 40
}

async function pointer(contents) {
  const [x, y] = await read(contents, function listen() {
    const canvas = document.querySelector('canvas')
    canvas.addEventListener('pointerdown', event => {
      window.testPointer = event.isTrusted && event.pointerType === 'mouse'
    }, { once: true })
    return [Math.round(innerWidth * .72), Math.round(innerHeight * .52)]
  })
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
    contents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
  }
  await until(contents, function playerOneBoost() {
    return window.testPointer && document.querySelector('#scores .score:first-child i').style.transform !== 'scaleX(1)'
  })
}

async function pace(contents) {
  const results = {}
  const client = contents.debugger
  try {
    for (const [key, value] of [['normal', 'no-preference'], ['reduced', 'reduce']]) {
      await client.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
      const state = () => read(contents, function raceState() {
        return [matchMedia('(prefers-reduced-motion: reduce)').matches, document.body.dataset.page,
          document.querySelectorAll('#scores .score').length, document.getElementById('progress').firstChild.style.transform]
      })
      const before = await state()
      results[key] = await timing(contents, 120)
      const after = await state()
      assert.deepEqual(after.slice(0, 3), [key === 'reduced', 'flight', 4])
      assert.notEqual(after[3], before[3])
      await until(contents, pixels)
    }
  } finally {
    await client.sendCommand('Emulation.setEmulatedMedia', { features: [] })
  }
  return results
}

async function pressure(contents) {
  assert.ok(contents.isOffscreen())
  const original = contents.frameRate
  const size = { width: 1920, height: 1080 }
  const dimensions = () => read(contents, function canvasSize() {
    const canvas = document.querySelector('canvas')
    return [innerWidth, innerHeight, canvas.width, canvas.height, canvas.clientWidth, canvas.clientHeight]
  })
  try {
    contents.frameRate = 20
    contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: size, viewSize: size,
      viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 2, scale: 1 })
    await until(contents, function television() {
      return innerWidth === 1920 && innerHeight === 1080 && devicePixelRatio === 2 &&
        document.querySelector('canvas').clientWidth === 1920 && !document.querySelector('#hud').hidden
    })
    const intervals = await timing(contents, 120)
    await until(contents, function adapted() {
      return document.body.dataset.page === 'flight' && document.querySelector('canvas').width === 1280
    })
    const moving = await dimensions()
    assert.deepEqual(moving.slice(0, 2), [1920, 1080])
    assert.deepEqual(moving.slice(4), [1920, 1080])
    assert.deepEqual(moving.slice(2, 4), [1280, 720])
    assert.ok(Math.abs(moving[2] * 9 / 16 - moving[3]) < 1)
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' })
    await until(contents, function paused() {
      return document.body.dataset.page === 'paused' && document.querySelector('canvas').width === 1280
    })
    const paused = await dimensions()
    assert.deepEqual(paused, moving)
    const output = await read(contents, function display() {
      return [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]
    })
    assert.deepEqual(output, [3840, 2160])
    return { intervals, moving: moving.slice(2, 4), paused: paused.slice(2, 4), output }
  } finally {
    contents.frameRate = original
    contents.disableDeviceEmulation()
  }
}

async function race(game, stage) {
  const { contents } = game
  await until(contents, pixels)
  await read(contents, function grid() {
    document.getElementById('start').click()
    document.getElementById('crew').click()
  })
  assert.equal(game.playerCount, 4)
  const guests = [null, pad('Standard'), pad('Switch', { switchLayout: true }), pad('Fourth')]
  await game.input(guests)
  await read(contents, async function neutral() {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  for (const guest of guests.slice(1)) guest.buttons[guest.switchLayout ? 1 : 0] = 1
  await game.input(guests)
  await until(contents, function joined() { return document.querySelectorAll('#grid .joined').length === 4 })
  for (const guest of guests.slice(1)) guest.buttons.fill(0)
  await game.input(guests)
  await read(contents, function takeoff() { document.getElementById('takeoff').click() })
  await until(contents, function flight() {
    return document.body.dataset.page === 'flight' && document.querySelectorAll('#scores .score').length === 4
  })
  await until(contents, function racing() {
    return document.getElementById('countdown').hidden && Number(document.getElementById('timer').textContent) < 60
  }, 12000)
  guests[3].axes[0] = -0.7
  guests[3].buttons[0] = 1
  await game.input(guests)
  await until(contents, function boosted() {
    return document.querySelector('#scores .score:last-child i').style.transform !== 'scaleX(1)'
  })
  await pointer(contents)
  await until(contents, pixels)
  await require('./snapshot.cjs').snapshot(contents, 'race')
  stage('timing')
  const pacing = await pace(contents)
  stage('pressure')
  pacing.pressure = await pressure(contents)
  await read(contents, function exit() { document.getElementById('exit').click() })
  await game.input(Array(4).fill(null))
  assert.equal(await read(contents, function title() { return document.body.dataset.page }), 'title')
  assert.equal(game.playerCount, 1)
  return pacing
}

// Execute once in the game document. A slow host can miss an entire
// countdown label between IPC calls. Require two different rendered positions
// and a clock consistent with at least one real second of simulation.
// The offline Boot guest may need extra wall time to render the same
// second. Keep the progress, timer, screen and monotonicity checks intact.
function firstSecondFlown(timeout = 4500) {
  const duration = Circuit.tour[0].seconds
  const bar = document.getElementById('progress').firstChild
  const timer = document.getElementById('timer')
  return new Promise(resolve => {
    let frame, previous, issue = 'stalled'
    const limit = setTimeout(() => finish(issue), timeout)
    function finish(state) {
      clearTimeout(limit)
      cancelAnimationFrame(frame)
      resolve(state)
    }
    function inspect() {
      if (document.body.dataset.page !== 'flight') return finish('view')
      const scale = /^scaleX\(([0-9.e+-]+)\)$/.exec(bar.style.transform)
      const flown = scale ? Number(scale[1]) * duration : NaN
      if (!Number.isFinite(flown) || flown < 0 || flown >= duration || flown < previous) return finish('view')
      if (flown > previous) {
        // A rounded CSS scale can straddle a boundary for a frame. Wait
        // for both values to agree without rounding a short flight up.
        const elapsed = Math.floor(flown)
        if (elapsed >= 1) {
          if (timer.textContent === Circuit.time(duration - elapsed)) return finish('advanced')
          issue = 'clock'
        }
      }
      previous = flown
      frame = requestAnimationFrame(inspect)
    }
    inspect()
  })
}

async function startFlight(game) {
  const { contents } = game
  await until(contents, function pilotsReady() { return !document.body.hasAttribute('aria-busy') })
  assert.ok(await read(contents, function empty() {
    return localStorage.getItem(Circuit.slotKey(0)) === null && localStorage.getItem(Circuit.slotKey(1)) === null
  }))
  await read(contents, function newPilot() {
    document.getElementById('campaign').click()
    document.getElementById('file0').click()
    document.getElementById('pilot-name').value = 'Test flight'
    document.getElementById('save-name').click()
  })
  await until(contents, function created() { return !!document.getElementById('launch') && !document.body.hasAttribute('aria-busy') })
  await read(contents, function launch() { document.getElementById('launch').click() })
  await until(contents, function firstFlight() { return document.body.dataset.page === 'flight' })
  await until(contents, pixels)
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Space' })
  const progress = await read(contents, firstSecondFlown, driverWait(4500))
  if (progress !== 'advanced') {
    const issue = ['view', 'clock', 'stalled'].includes(progress) ? progress : 'view'
    throw new Error('Flight progress check failed (' + issue + ')')
  }
}

async function campaign(game) {
  const { contents } = game
  await startFlight(game)
  await game.suspend()
  if (game.saves) await game.resume()
  const result = await read(contents, async function checkpoint() {
    const pilot = TeleOS.saves ? (await TeleOS.saves.read(1)).entry.payload :
      Circuit.readPilot(localStorage.getItem(Circuit.slotKey(0)))
    return [pilot.name, pilot.live?.t, pilot.live?.trace?.lanes.length, document.getElementById('warning').hidden]
  })
  assert.equal(result[0], 'Test flight')
  assert.ok(result[1] >= 1 && result[2] >= 6 && result[3])
  const tour = await completeTour(contents)
  if (game.saves) {
    await game.suspend()
    result[1] = await read(contents, function finalTick() {
      return JSON.parse(window.__teleos.saveCheckpoint()).request.payload.live.t
    })
  }
  return { checkpoint: result[1], ...tour }
}

async function verifyComet(game, { window, view, appDir, target, stage }) {
  stage('race')
  const bounds = window.getSize()
  window.setSize(900, 560)
  await until(game.contents, function resized() { return innerWidth === 900 && innerHeight > 0 })
  await until(game.contents, pixels)
  window.setSize(...bounds)
  await until(game.contents, function restoredViewport() { return innerWidth > 900 })
  const pacing = await race(game, stage)
  stage('campaign')
  const { checkpoint, scores, samples, tourDigest } = await campaign(game)
  await retire(game.contents, () => {
    window.contentView.removeChildView(view)
    return game.close()
  })
  stage('replay')
  const cartridge = openCartridge(appDir, target)
  const second = open(window, cartridge, undefined, undefined, game.callbacks.saves)
  try {
    await second.game.load()
    await checkTour(second.contents, scores)
    await until(second.contents, function adopted() { return !document.body.hasAttribute('aria-busy') })
    const saved = await read(second.contents, async function restored() {
      const pilot = (await TeleOS.saves.read(1)).entry.payload
      const replay = (await TeleOS.saves.read(2)).entry.payload
      const ghost = Circuit.ghost(Circuit.create('tour', replay, { seed: 15 }), replay)
      document.getElementById('campaign').click()
      document.getElementById('file0').click()
      const launch = document.getElementById('launch')
      const resume = launch.textContent.includes('Continue flight')
      launch.click()
      return [pilot.live.t, resume, document.body.dataset.page, Number.isFinite(ghost?.lane)]
    })
    assert.deepEqual(saved, [checkpoint, true, 'flight', true])
    await until(second.contents, pixels)
  } finally { await second.close() }
  return { canvas: true, resize: true, players: 4, pointer: true, pacing, campaign: true, replay: true,
    courses: scores.length, stars: 42, upgrades: 12, ghosts: scores.length, samples, tourDigest, resourcesIntact: true }
}

module.exports = { verifyComet, startFlight, campaign, firstSecondFlown }
