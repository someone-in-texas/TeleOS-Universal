'use strict'
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { read, until, retire } = require('./renderer.cjs')
const { grant } = require('../runtime/assets.cjs')
const { createView } = require('../runtime/view.cjs')
const { GameSession, deadline } = require('../runtime/session.cjs')

// This fixture lives only inside the native smoke test. Its first bytes
// inspect the API before any defer scripts, modules or author listeners.
function fixture(id, version, broken = false) {
  const metadata = { id, version, entry: 'index.html', maxPlayers: 4, managed: false,
    windowedOnly: '[data-native]', panel: '#picker', rawHoripad: true }
  const html = `<!doctype html><script>
    window.early = [document.readyState, TeleOS.version, TeleOS.id, TeleOS.playerCount, TeleOS.maxPlayers]
    window.initial = [TeleOS.fullscreen, TeleOS.suspended, navigator.getGamepads().map(pad =>
      pad ? [pad.id, pad.buttons[0].pressed, pad.axes[0]] : null)]
    window.loadedMarker = localStorage.getItem("marker")
    window.stopped = localStorage.getItem("close-events")
    const events = []
    for (const name of ['teleos:close', 'pagehide']) addEventListener(name, e => {
      events.push([name, !!e.persisted])
      if (events.length <= 2) localStorage.setItem('close-events', JSON.stringify(events))
    })
    ${broken ? 'throw Error("expected startup failure")' : ''}
  </script><script type="module" src="start.mjs"></script>
  <aside hidden id="picker"><button>Browser picker</button></aside>
  <button id="keep" data-native>Keep this binding</button>`
  const assets = new Map([
    [metadata.entry, Buffer.from(html)],
    ['start.mjs', Buffer.from("import { check } from './probe.mjs'; window.moduleReady = check()")],
    ['probe.mjs', Buffer.from('export function check() { return TeleOS.id }')]
  ])
  return { metadata, access: grant(metadata, assets) }
}

function open(window, cartridge, files, permission, saves) {
  const view = createView(cartridge, { permission })
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 800, height: 450 })
  const contents = view.webContents
  const requests = []
  const game = new GameSession(contents, cartridge, { home: flag => requests.push(flag), files, saves })
  let closing
  function close() {
    return closing ??= retire(contents, () => {
      window.contentView.removeChildView(view)
      return game.close()
    })
  }
  return { game, view, contents, requests, close }
}

async function documents({ window, stage }) {
  const active = new Set()
  function track(...args) {
    const document = open(...args)
    active.add(document)
    document.contents.once('destroyed', () => active.delete(document))
    return document
  }
  try {
    return await exercise(window, track, stage)
  } finally {
    await Promise.all([...active].map(document => document.close()))
  }
}

async function exercise(window, open, stage) {
  // Finish both reader paths alongside the cartridge log, before the
  // renderer churn of the lifecycle, video and startup failure fixtures.
  await require('./source-log.cjs').sourceLog(window, open, stage)
  stage('api')
  await firstFrame(window, open)
  const bridge = await require('./api.cjs').bridge(window, open)
  const scheduling = await require('./scheduling.cjs').scheduling(window, open)
  stage('close')
  const closeFallback = await blockedClose(window, open)
  stage('input')
  const id = 'example.lifecycle'
  const cartridge = fixture(id, '1')
  const first = open(window, cartridge)
  const { game, contents } = first
  const partition = contents.session
  assert.throws(() => createView(cartridge), /already open/)
  await game.load('opening')
  await require('./editing.cjs').editing(game)
  assert.deepEqual(await read(contents, function early() {
    localStorage.setItem('marker', 'test')
    return [window.early, window.moduleReady, window.loadedMarker, location.hash, TeleOS.suspended]
  }), [['loading', 1, id, 4, 4], id, null, '#opening', false])
  await until(contents, function panel() { return !!document.querySelector('[data-teleos-controller]') })
  await read(contents, function requests() {
    document.getElementById('picker').hidden = true
    document.querySelector('[data-teleos-controller]').click()
    TeleOS.home()
  })
  assert.deepEqual(await read(contents, function panelState() {
    return [document.querySelectorAll('[data-teleos-controller]').length,
      document.getElementById('picker').hidden, document.getElementById('keep').textContent]
  }), [1, false, 'Keep this binding'])
  assert.deepEqual(first.requests, [true, false])
  const polls = await require('./pads.cjs').verifyPads(first)
  await game.displayMode(true)
  await require('./files.cjs').protectedFiles(contents)
  assert.equal(await read(contents, function disabled() { return document.getElementById('keep').disabled }), true)
  await game.displayMode(false)
  assert.equal(await read(contents, function restored() { return document.getElementById('keep').disabled }), false)
  await game.suspend()
  const clock = await read(contents, function started() {
    window.timerRan = false
    setTimeout(() => { window.timerRan = true }, 50)
    TeleOS.showControllers()
    TeleOS.home()
    return performance.now()
  })
  await until(contents, function cooperativeTimer() { return window.timerRan && TeleOS.suspended })
  assert.ok(await read(contents, function elapsed() { return performance.now() }) > clock)
  assert.deepEqual(first.requests, [true, false])
  await first.close()
  const next = open(window, fixture(id, '2'))
  assert.equal(next.contents.session, partition)
  await next.game.load()
  assert.deepEqual(await read(next.contents, function saved() {
    return [window.loadedMarker, JSON.parse(window.stopped), TeleOS.suspended]
  }), ['test', [['teleos:close', false], ['pagehide', false]], false])
  await next.close()
  const other = open(window, fixture('example.separate', '2'))
  assert.notEqual(other.contents.session, partition)
  await other.game.load()
  assert.deepEqual(await read(other.contents, function separate() {
    return [window.loadedMarker, window.stopped]
  }), [null, null])
  stage('render')
  const rendering = await require('./rendering.cjs').rendering(other)
  const { record, video } = require('./video.cjs')
  const clip = await read(other.contents, record)
  await other.close()
  rendering.video = await video(window, open, clip)
  const broken = open(window, fixture('example.broken', '1', true))
  await assert.rejects(broken.game.load(), /startup script failed/)
  await broken.close()
  stage('files')
  await require('./network.cjs').network(window, open)
  await require('./files.cjs').fileInputs(window, open, fixture('example.files', '1'))
  await require('./files.cjs').fileExports(window, open, fixture('example.downloads', '1'))
  return { rendering, bridge, scheduling, syntheticPads: true, syntheticRumble: true, documentStart: true, reload: true,
    cooperative: true, idIsolation: true, startupError: true, polls,
    closeOrder: true, closeFallback, editing: true, sourceLog: true, readerLayout: true, simulatedNetwork: true,
    fileGuard: true, fileInputs: true, fileExports: true }
}

// Stop only this synthetic page inside its close handler. A debugger
// breakpoint holds the reply without spinning a CPU or opening a port.
async function blockedClose(window, open) {
  const id = 'example.late-close'
  const first = open(window, fixture(id, '1'))
  const { contents, game } = first
  await game.load()
  const client = contents.debugger
  let stops = 0
  let timeouts = 0
  let elapsed
  const observe = (_event, method) => { if (method === 'Debugger.paused') stops++ }
  client.on('message', observe)
  game.callbacks.closeTimeout = () => {
    timeouts++
    elapsed = performance.now() - start
  }
  await client.sendCommand('Debugger.enable')
  await read(contents, function interrupt() {
    window.ephemeral = true
    localStorage.setItem('marker', 'before')
    addEventListener('teleos:close', () => {
      debugger
      // Detaching the debugger can allow synchronous work to finish
      // during teardown. A timeout does not roll back game-owned saves.
      localStorage.setItem('on-close', 'written')
      TeleOS.home()
      TeleOS.setPlayerCount(2)
    })
  })
  const start = performance.now()
  const done = first.close()
  assert.equal(game.close(), game.close())
  await done
  client.removeListener('message', observe)
  assert.equal(stops, 1)
  assert.equal(timeouts, 1)
  assert.deepEqual(first.requests, [])
  assert.equal(game.playerCount, 4)
  assert.ok(elapsed >= 1450 && elapsed < 3000, 'Close fallback outside the expected time')
  const next = open(window, fixture(id, '2'))
  try {
    await next.game.load()
    const result = await read(next.contents, function fresh() {
      return [window.ephemeral === undefined, window.loadedMarker, TeleOS.suspended, localStorage.getItem('on-close')]
    })
    assert.deepEqual(result.slice(0, 3), [true, 'before', false])
    assert.ok([null, 'written'].includes(result[3]))
    return { milliseconds: Math.round(elapsed), closeWrite: result[3] === 'written' }
  } finally {
    await next.close()
  }
}

async function firstFrame(window, open) {
  const { pad } = require('./pads.cjs')
  const { game, contents, close } = open(window, fixture('example.first-frame', '1'))
  const launch = pad('Launch')
  launch.buttons[0] = 1
  launch.axes[0] = 1
  try {
    await game.input([null, launch, null, null])
    await game.displayMode(true)
    await game.load()
    const initial = () => read(contents, function documentStart() {
      return [window.initial, document.getElementById('keep').disabled, TeleOS.playerCount, document.readyState]
    })
    assert.deepEqual(await initial(), [[true, false, [null, ['Launch', false, 0], null, null]], true, 4, 'complete'])
    await read(contents, function reduce() { TeleOS.setPlayerCount(1) })
    assert.equal(game.playerCount, 1)
    await game.suspend()
    await game.input([null, null, null, pad('New')])
    await game.displayMode(false)
    const loaded = once(contents, 'did-finish-load')
    contents.reload()
    await deadline(loaded, 5000, 'Could not reload game')
    assert.deepEqual(await initial(), [[false, true, [null, null, null, ['New', false, 0]]], false, 4, 'complete'])
    await game.resume()
    assert.deepEqual(await read(contents, function live() {
      return [TeleOS.suspended, TeleOS.fullscreen, navigator.getGamepads()[3].id]
    }), [false, false, 'New'])
  } finally {
    await close()
  }
}

module.exports = { documents, fixture, open }
