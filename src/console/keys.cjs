'use strict'

const keys = new Map(Object.entries({
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  Enter: 'select', NumpadEnter: 'select', Space: 'select', Escape: 'back',
  Backspace: 'close', Delete: 'close', Home: 'home', KeyI: 'details', KeyP: 'power',
  KeyG: 'library', KeyV: 'gallery', KeyS: 'stats', KeyL: 'log', KeyC: 'controllers',
  KeyT: 'today', KeyH: 'hideControls', BracketLeft: 'previous', BracketRight: 'next'
}))
const chords = new Map(Object.entries({
  KeyH: 'home', Enter: 'home', NumpadEnter: 'home', KeyK: 'controllers', KeyB: 'shop',
  Comma: 'settings', KeyL: 'log', KeyY: 'stats', KeyR: 'refresh', KeyO: 'add', KeyQ: 'quit',
  'shift-KeyS': 'capture', 'shift-KeyG': 'gallery', 'shift-KeyW': 'close', 'shift-KeyH': 'hide'
}))

function shortcut(input, area, mac) {
  const { code, alt, shift, meta, control } = input
  if (!area || alt || input.isComposing) return
  if (mac && meta && control && !shift && code === 'KeyF') return 'full'
  if (!mac && !meta && !control && !shift && code === 'F11') return 'full'
  if (mac ? meta && !control : control && !meta) return chords.get((shift ? 'shift-' : '') + code)
  if (meta || control || area !== 'home') return
  if (code === 'Tab') return shift ? 'previous' : 'next'
  if (!shift) return keys.get(code)
}

function routeKeys(contents, mac, area, run) {
  const held = new Set()
  contents.on('before-input-event', (event, input) => {
    if (input.type === 'keyUp') {
      if (held.delete(input.code)) event.preventDefault()
      return
    }
    if (input.type !== 'keyDown') return
    const action = shortcut(input, area(), mac)
    if (!action) return
    event.preventDefault()
    held.add(input.code)
    if (input.isAutoRepeat && !['left', 'right', 'up', 'down'].includes(action)) return
    run(action)
  })
  contents.on('blur', () => held.clear())
}

module.exports = { shortcut, routeKeys }
