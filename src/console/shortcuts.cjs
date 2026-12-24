'use strict'

// Match the logical KeyChord representation. The primary modifier is
// Command on macOS and Control on Windows and Linux.
const primary = 1, shift = 2, option = 4, control = 8
const shifted = primary | shift
const full = Object.freeze({ key: 'F11', modifiers: 0 })
const home = Object.freeze({ key: '\r', modifiers: primary })
const actions = Object.freeze({
  home: 'Home / Resume', hide: 'Hide TeleOS', controllers: 'Controllers', shops: 'Discover',
  settings: 'Settings', fullScreen: 'Toggle Full Screen'
})
const commands = { home: 'home', hide: 'hide', controllers: 'controllers', shops: 'shop',
  settings: 'settings', fullScreen: 'full' }
const fixed = [
  ['o', primary, 'Add Game', 'add'], ['r', primary, 'Refresh', 'refresh'],
  ['l', primary, 'Developer Log', 'log'], ['y', primary, 'Play Stats', 'stats'],
  ['s', shifted, 'Take Screenshot', 'capture'], ['g', shifted, 'Gallery', 'gallery'],
  ['w', shifted, 'Close Game', 'close'], ['?', primary, 'Help', 'help'], ['/', shifted, 'Help', 'help'],
  ['q', primary, 'Quit TeleOS', 'quit'], ['m', primary, 'Minimize', 'minimize'],
  ['w', primary, 'Close Window', 'quit'], ['h', primary | option, 'Hide Others'],
  ['`', primary, 'Switch Windows'], ['`', shifted, 'Switch Windows'], ['.', primary, 'Cancel'],
  ['a', primary, 'Select All'], ['c', primary, 'Copy'], ['x', primary, 'Cut'], ['v', primary, 'Paste'],
  ['z', primary, 'Undo'], ['z', shifted, 'Redo'], ['v', shifted | option, 'Paste and Match Style'],
  ['i', primary, 'Italic'], ['u', primary, 'Underline']
]
const reserved = new Map(fixed.map(([key, modifiers, title, command]) => [modifiers + key, { title, command }]))
const defaults = {
  home: { key: 'h', modifiers: primary }, hide: { key: 'h', modifiers: shifted },
  controllers: { key: 'k', modifiers: primary }, shops: { key: 'b', modifiers: primary },
  settings: { key: ',', modifiers: primary }, fullScreen: { key: 'f', modifiers: primary | control }
}
for (const chord of Object.values(defaults)) Object.freeze(chord)

function same(a, b) {
  return a === b || (!!a && !!b && a.key === b.key && a.modifiers === b.modifiers)
}

function label(chord, mac) {
  if (!chord) return 'None'
  const { key, modifiers } = chord
  const base = key === '\r' ? mac ? '↩' : 'Enter' : key.toUpperCase()
  if (!mac) return (modifiers & primary ? 'Ctrl+' : '') + (modifiers & option ? 'Alt+' : '') +
    (modifiers & shift ? 'Shift+' : '') + base
  return (modifiers & control ? '⌃' : '') + (modifiers & option ? '⌥' : '') +
    (modifiers & shift ? '⇧' : '') + (modifiers & primary ? '⌘' : '') + base
}

const punctuation = {
  Comma: ',<', Period: '.>', Slash: '/?', Semicolon: ';:', Quote: "'\"", BracketLeft: '[{',
  BracketRight: ']}', Backquote: '`~', Backslash: '\\|', Minus: '-_', Equal: '=+'
}
function character(input) {
  const { code, key } = input
  if (code === 'Enter' || code === 'NumpadEnter') return '\r'
  const digit = /^Digit[0-9]$/.test(code) ? code.at(-1) : null
  const pair = digit ? digit + ')!@#$%^&*('[digit] : Object.hasOwn(punctuation, code) ? punctuation[code] : null
  // Prefer logical characters over hardware position. Only undo Shift for
  // a known base/shift pair, preserving layout or remapping differences.
  if (input.shift && pair && pair[1] === key) return pair[0]
  if (key && !/^[\x00-\x1f]$/.test(key)) return key.toLowerCase()
  return pair?.[0] || (/^Key[A-Z]$/.test(code) ? code.at(-1).toLowerCase() : '')
}

function chordFor(input, mac) {
  if (input.isComposing || (mac ? !input.meta : !input.control || input.meta)) return
  const modifiers = primary | (input.shift ? shift : 0) | (input.alt ? option : 0) |
    (mac && input.control ? control : 0)
  return { key: character(input), modifiers }
}

class Shortcuts {
  constructor(mac, saved) {
    this.mac = mac
    this.resetAll()
    if (!saved || Array.isArray(saved) || typeof saved !== 'object') return
    // Free changed defaults together so a saved swap can be restored in
    // either order. One invalid entry invalidates the whole candidate.
    for (const action of Object.keys(saved)) {
      if (!Object.hasOwn(actions, action)) return this.resetAll()
      this.values[action] = null
    }
    for (const [action, value] of Object.entries(saved)) {
      if (this.assign(action, value)) return this.resetAll()
    }
  }

  defaultFor(action) {
    return !this.mac && action === 'fullScreen' ? full : defaults[action]
  }

  resetAll() {
    this.values = Object.fromEntries(Object.keys(actions).map(name => [name, this.defaultFor(name)]))
  }

  changed(action) { return !same(this.values[action], this.defaultFor(action)) }

  overrides() {
    return Object.fromEntries(Object.entries(this.values).filter(([name]) => this.changed(name)))
  }

  hint(action) { return label(this.values[action], this.mac) }

  owner(chord) {
    return Object.keys(actions).find(name => same(this.values[name], chord))
  }

  assign(action, chord) {
    if (!Object.hasOwn(actions, action)) return 'Unknown command.'
    if (chord !== null) {
      if (same(chord, home)) return label(home, this.mac) + ' is always available for Home / Resume.'
      const { key, modifiers } = chord || {}
      // Foundation's alphanumeric character set includes combining marks.
      // Like KeyChord, require one UTF-16 unit after case conversion.
      if (typeof key !== 'string' || key.length !== 1 || !/^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u.test(key) ||
          key.toLowerCase() !== key || !Number.isInteger(modifiers) || !(modifiers & primary) ||
          modifiers < 1 || modifiers > (this.mac ? 15 : 7) || Object.keys(chord).length !== 2) {
        return 'Hold ' + (this.mac ? '⌘' : 'Ctrl') + ' and press a letter, number or punctuation key.'
      }
      const owner = this.owner(chord)
      const display = label(chord, this.mac)
      if (owner && owner !== action) return display + ' is already used for ' + actions[owner] + '.'
      const locked = reserved.get(modifiers + key)
      if (locked) return display + ' is reserved for ' + locked.title + '.'
    }
    this.values[action] = chord && Object.freeze({ key: chord.key, modifiers: chord.modifiers })
  }

  restore(action) {
    const chord = this.defaultFor(action)
    if (chord === full) this.values.fullScreen = full
    else return this.assign(action, chord)
  }

  command(input) {
    if (input.isComposing) return
    if (!this.mac && input.code === 'F11' && !input.control && !input.meta && !input.alt && !input.shift &&
        this.values.fullScreen === full) return 'full'
    const chord = chordFor(input, this.mac)
    if (!chord) return
    if (same(chord, home)) return 'home'
    const owner = this.owner(chord)
    if (owner) return commands[owner]
    return reserved.get(chord.modifiers + chord.key)?.command
  }
}

module.exports = { Shortcuts, actions, label, chordFor }
