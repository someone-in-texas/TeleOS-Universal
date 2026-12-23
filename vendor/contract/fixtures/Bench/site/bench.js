'use strict'
const el = id => document.getElementById(id)
const api = window.TeleOS
const summary = el('result')
const signal = el('event')
let pulses = 0

function pulse() {
  signal.value = 'Pulse ' + ++pulses
}

el('pulse').addEventListener('click', pulse)
window.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.target === el('pulse')) return
  event.preventDefault()
  if (!event.repeat) pulse()
})

for (const type of ['teleos:suspend', 'teleos:resume', 'teleos:fullscreenchange', 'teleos:close']) {
  window.addEventListener(type, () => { signal.value = type })
}

function sample() {
  const pads = navigator.getGamepads()
  Array.from(el('seats').children).forEach((tile, i) => {
    const pad = pads[i]
    const pressed = pad ? pad.buttons.filter(button => button.pressed).length : 0
    const label = pad ? (pressed ? pressed + ' pressed' : 'Connected') : 'Empty'
    if (tile.lastElementChild.textContent !== label) tile.lastElementChild.textContent = label
    tile.toggleAttribute('data-active', Boolean(pad))
  })
  requestAnimationFrame(sample)
}

if (api) {
  el('mode').textContent = 'TeleOS bridge v' + api.version + ' · ' + api.id
  const pads = navigator.getGamepads()
  const valid = api.version === 1 && api.id === 'example.bench' && api.maxPlayers === 4 &&
    pads.length === 4 && pads !== navigator.getGamepads() && api.pollGamepads().length === 4 &&
    api.setPlayerCount(2) === true && api.playerCount === 2 &&
    api.setPlayerCount(5) === false && api.playerCount === 2 &&
    api.setPlayerCount(4) === true && api.playerCount === 4
  summary.textContent = valid ? 'Bridge checks passed' : 'Bridge mismatch'
  sample()
} else {
  el('mode').textContent = 'Browser preview · no host bridge'
  summary.textContent = 'Local page only · host checks skipped'
}
