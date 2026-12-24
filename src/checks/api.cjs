'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { grant } = require('../runtime/assets.cjs')
const { read } = require('./renderer.cjs')

// Use one script and one expected trace in both engines. WebKit runs the
// original document-start script. Chromium runs the built Universal bridge.
const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<script>
  window.opening = [document.readyState, TeleOS.version, TeleOS.id, TeleOS.playerCount, TeleOS.maxPlayers]
</script>
<main><button id="binding">Calibrate</button><button id="custom">Export</button>
<button id="locked" disabled data-teleos-windowed>Locked</button>
<a id="download" download>Save</a><input id="picker"></main>`

const cases = [
  { id: 'example.bridge', managed: true, panel: '#devices', windowedOnly: '#custom, .windowed-tool' },
  { id: 'example.invalid-selection', managed: false, panel: ']', windowedOnly: ']' }
].map(settings => ({ ...settings, version: '1', entry: 'index.html', maxPlayers: 3, rawHoripad: true }))

async function observe() {
  const get = id => document.getElementById(id)
  const inspect = (obj, key) => {
    const d = Object.getOwnPropertyDescriptor(obj, key)
    return [d.enumerable, d.configurable, d.writable ?? false, typeof d.get, typeof d.set]
  }
  const result = {
    opening: window.opening,
    api: Object.keys(TeleOS).sort(),
    frozen: [TeleOS, window.__teleos].every(Object.isFrozen),
    descriptors: [inspect(window, 'TeleOS'), inspect(navigator, 'getGamepads'),
      ...['playerCount', 'suspended', 'fullscreen'].map(name => inspect(TeleOS, name))]
  }

  const mount = () => {
    const panel = document.createElement('aside')
    panel.id = 'devices'
    panel.hidden = true
    panel.innerHTML = '<button>Browser picker</button>'
    return panel
  }
  const state = () => [get('devices').hidden, get('devices').textContent,
    document.querySelectorAll('[data-teleos-controller]').length]
  document.body.append(mount())
  await Promise.resolve()
  result.panels = [state()]
  get('devices').hidden = true
  get('devices').replaceChildren('Updated')
  await Promise.resolve()
  result.panels.push(state())
  get('devices').replaceWith(mount())
  await Promise.resolve()
  result.panels.push(state())
  document.querySelector('[data-teleos-controller]')?.click()
  TeleOS.showControllers()
  TeleOS.home()
  result.binding = get('binding').textContent

  const events = result.events = []
  for (const name of ['blur', 'teleos:suspend', 'focus', 'teleos:resume', 'teleos:fullscreenchange']) {
    addEventListener(name, event => {
      if (!event.isTrusted) events.push([name, TeleOS.suspended, TeleOS.fullscreen])
    })
  }
  const controls = () => [document.documentElement.hasAttribute('data-teleos-fullscreen'),
    get('custom').disabled, get('locked').disabled, get('download').inert, get('picker').disabled]
  __teleos.displayMode(true)
  __teleos.displayMode(true)
  get('picker').type = 'file'
  await Promise.resolve()
  result.modes = [controls()]
  get('picker').type = 'text'
  get('download').removeAttribute('download')
  await Promise.resolve()
  result.modes.push(controls())

  // Class changes alone are not observed by the pinned bridge. Track a
  // button through role changes, removal and reinsertion in both engines.
  const button = document.createElement('button')
  document.body.append(button)
  await Promise.resolve()
  button.className = 'windowed-tool'
  await Promise.resolve()
  const dynamic = result.dynamic = { classOnly: button.disabled }
  button.setAttribute('data-teleos-windowed', '')
  await Promise.resolve()
  dynamic.marked = button.disabled
  button.disabled = false
  await Promise.resolve()
  dynamic.attemptedEnable = button.disabled
  button.removeAttribute('data-teleos-windowed')
  await Promise.resolve()
  dynamic.unmarked = button.disabled
  button.className = ''
  await Promise.resolve()
  dynamic.classRemoved = button.disabled
  button.remove()
  await Promise.resolve()
  dynamic.detached = button.disabled
  button.className = 'windowed-tool'
  document.body.append(button)
  await Promise.resolve()
  dynamic.inserted = button.disabled
  __teleos.displayMode(false)
  dynamic.windowed = button.disabled
  button.remove()
  result.modes.push(controls())

  const device = (index, value, stick) => {
    const buttons = Array(16).fill(0)
    buttons[index === 0 ? 0 : 15] = value
    return { index, id: 'Test ' + index, switchLayout: index === 2, axes: [stick, 0, 0, 0], buttons,
      verifiedHoripad: index === 2 }
  }
  const edges = result.edges = []
  for (const name of ['gamepadconnected', 'gamepaddisconnected']) {
    addEventListener(name, event => edges.push([event.gamepad.index, event.gamepad.connected]))
  }
  const clock = Object.getOwnPropertyDescriptor(performance, 'now')
  let time = 0
  Object.defineProperty(performance, 'now', { value: () => time, configurable: true })
  try {
    const initial = [device(0, 0, 0), null, device(2, 1, 0), null]
    __teleos.input(initial)
    const pads = TeleOS.pollGamepads()
    const raw = pads[2]
    result.pads = [pads.length, pads[1], pads[3], navigator.getGamepads() !== pads,
      pads[0].mapping, pads[0].buttons.length, pads[0].axes.length, pads[0].buttons[16].value,
      raw.mapping, raw.switchLayout, raw.buttons.length, raw.axes.length, raw.axes[0], raw.buttons[15].value,
      [raw, raw.buttons, raw.axes, ...raw.buttons].every(Object.isFrozen)]
    result.taps = []
    for (const age of [0, 79, 80, 81]) {
      time += 100
      __teleos.inputAt(0, device(0, 1, 1))
      time += age
      __teleos.inputAt(0, device(0, 0, -0.5))
      const live = navigator.getGamepads()
      const tap = TeleOS.pollGamepads()[0]
      result.taps.push([live[0].buttons[0].pressed, tap.buttons[0].pressed, tap.axes[0],
        TeleOS.pollGamepads()[0].buttons[0].pressed, live[2] === raw])
    }
    __teleos.suspend()
    __teleos.suspend()
    const paused = navigator.getGamepads()
    result.paused = [paused[0].axes[0], paused[2].mapping, paused[2].axes[0], TeleOS.suspended]
    __teleos.resume(initial)
    __teleos.resume(initial)
    result.counts = [0, '1', null, 2.5, 4, 3, 1, 1].map(n => TeleOS.setPlayerCount(n))
    result.hidden = [TeleOS.playerCount, navigator.getGamepads()[2], TeleOS.getRumbleCapabilities(2)]
    __teleos.input([null, null, null, null])
  } finally {
    if (clock) Object.defineProperty(performance, 'now', clock)
    else delete performance.now
  }
  return result
}

function expected(metadata) {
  const valid = metadata.panel === '#devices'
  const panel = [false, 'Manage controllers in TeleOS', 1]
  const original = [true, 'Browser picker', 0]
  const locked = [false, false, false, 'undefined', 'undefined']
  const getter = [true, false, false, 'function', 'undefined']
  const messages = [...(valid ? ['controllers'] : []), 'controllers', 'home', 'players:1']
  const trace = {
    opening: ['loading', 1, metadata.id, 3, 3],
    api: ['fullscreen', 'getRumbleCapabilities', 'home', 'id', 'maxPlayers', 'playerCount',
      'pollGamepads', 'setPlayerCount', 'showControllers', 'suspended', 'version'],
    frozen: true, descriptors: [locked, locked, getter, getter, getter],
    panels: valid ? [panel, panel, panel] : [original, [true, 'Updated', 0], original],
    binding: 'Calibrate',
    events: [['teleos:fullscreenchange', false, true], ['teleos:fullscreenchange', false, false],
      ['blur', true, false], ['teleos:suspend', true, false], ['focus', false, false], ['teleos:resume', false, false]],
    modes: [[true, valid, true, true, true], [true, valid, true, false, false], [false, false, true, false, false]],
    dynamic: { classOnly: false, marked: true, attemptedEnable: true, unmarked: valid,
      classRemoved: valid, detached: false, inserted: valid, windowed: false },
    edges: [[0, true], [2, true], [2, false], [0, false]],
    pads: [4, null, null, true, 'standard', 17, 4, 0, '', true, 16, 5, 2 * 2 / 7 - 1, 0, true],
    taps: [true, true, true, false].map(value => [false, value, -0.5, false, true]),
    paused: [0, '', 8 * 2 / 7 - 1, true],
    counts: [false, false, false, false, false, true, true, true],
    hidden: [1, null, null]
  }
  return { trace, messages }
}

function digest({ trace, messages }) {
  return createHash('sha256').update(JSON.stringify([Object.entries(trace).sort(), messages])).digest('hex')
}

const expectedBridge = Object.freeze(cases.map(metadata => digest(expected(metadata))))

function verifiedBridge(values) {
  return Array.isArray(values) && values.length === expectedBridge.length &&
    expectedBridge.every((value, i) => values[i] === value)
}

function check(metadata, trace, messages) {
  const target = expected(metadata)
  assert.deepEqual(messages, target.messages)
  assert.deepEqual(trace, target.trace)
  return digest({ trace, messages })
}

async function bridge(window, open) {
  const hashes = []
  for (const metadata of cases) {
    const access = grant(metadata, new Map([[metadata.entry, Buffer.from(html)]]))
    const { game, contents, close } = open(window, { metadata, access })
    const messages = []
    game.callbacks.home = controllers => messages.push(controllers ? 'controllers' : 'home')
    game.callbacks.players = count => { if (count !== metadata.maxPlayers) messages.push('players:' + count) }
    try {
      await game.load()
      hashes.push(check(metadata, await read(contents, observe), messages))
    } finally {
      await close()
    }
  }
  return hashes
}

module.exports = { bridge, cases, html, observe, check, expectedBridge, verifiedBridge }
