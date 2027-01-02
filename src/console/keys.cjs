'use strict'
const { keyCharacter } = require('../input/keyboard.cjs')
const { Shortcuts } = require('./shortcuts.cjs')
const { logKey } = require('../runtime/reader.cjs')

const keys = new Map(Object.entries({
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
  Enter: 'select', NumpadEnter: 'select', Space: 'select', Escape: 'back',
  Backspace: 'close', Delete: 'close'
}))
const homeKeys = new Map(Object.entries({
  p: 'power', g: 'library', v: 'gallery', s: 'stats', l: 'log', c: 'controllers'
}))
const defaults = [new Shortcuts(false), new Shortcuts(true)]
const repeatable = new Set(['left', 'right', 'up', 'down'])

function plain(input, area, mac, menu) {
  const { code, alt, meta, control } = input
  if (meta || control || alt) return
  if (code === 'F6' && (area === 'reader' || area === 'toolbar')) return 'logFocus'
  if (area === 'reader') return logKey(input, mac)
  if (area === 'toolbar' && code === 'Escape') return 'back'
  if (code === 'Home') return 'home'
  if (area !== 'home') return
  const panel = menu?.layer?.key
  const key = keyCharacter(input)
  if (panel === 'logError' && key === 'x') return 'details'
  if (code === 'Tab') {
    if (panel === 'stats') return // The calendar owns a local tab order.
    // Orca can use arrows for reading. Let Tab move within the open
    // panel regardless of which Home button opened it.
    if (panel === 'settings' || panel === 'logError' || panel === 'packageChecks' ||
        (panel && menu.screenReader)) return input.shift ? 'up' : 'down'
    return menu?.onTool || menu?.focus === 'library' ? 'up' : 'down'
  }
  if (panel === 'gallery') {
    if (code === 'PageUp') return 'previous'
    if (code === 'PageDown') return 'next'
  }
  if (key === 'm' && menu?.shopTrack) return 'shopMute'
  if (key === 't' && panel === 'stats') return 'today'
  if (key === 'h' && panel === 'gallery') return 'hideControls'
  if (key === 'i') return 'details'
  if (key === '[') return 'previous'
  if (key === ']') return 'next'
  return keys.get(code) || (!panel ? homeKeys.get(key) : undefined)
}

// Leave typing, selection, Tab traversal and platform edit shortcuts to
// the trusted Home field. Escape remains a host-owned cancel operation.
function editing(input, area, menu) {
  return area === 'home' && menu?.layer?.key === 'repository' && input.code !== 'Escape'
}

function shortcut(input, area, mac, menu) {
  if (!area || input.isComposing || editing(input, area, menu)) return
  const bindings = menu?.shortcuts || defaults[Number(mac)]
  return bindings.command(input) || plain(input, area, mac, menu)
}

// Share consumed keys across all views of the same window. A key that
// opened or closed a view may repeat or be released in the next one.
function routeKeys(contents, mac, area, run, { menu, held = new Map(), record, cancelPad } = {}) {
  const owner = Symbol()
  contents.on('before-input-event', (event, input) => {
    const { code, type, isAutoRepeat } = input
    const reviewing = cancelPad && menu?.layer?.key === 'packagePad'
    if (type === 'keyUp') {
      const prior = held.get(code)
      if ((held.delete(code) && !prior.passRelease) || reviewing) event.preventDefault()
      return
    }
    if (type !== 'keyDown') return
    if (reviewing) {
      // Any key cancels, even if it has no shortcut. Never replay the
      // press or its repeats against the listing behind the prompt.
      event.preventDefault()
      held.set(code, { owner })
      cancelPad()
      return
    }
    if (menu?.changing) {
      event.preventDefault()
      // A game may already have received this press. Suppress the repeat
      // but keep its release paired with the original keyDown.
      if (!isAutoRepeat || !held.has(code)) held.set(code, { owner, passRelease: isAutoRepeat })
      return
    }
    if (!isAutoRepeat) held.delete(code) // Some OS combinations omit release.
    else if (held.has(code)) {
      event.preventDefault()
      const prior = held.get(code)
      if (prior.context !== menu?.inputContext) prior.action = undefined
      if (prior.owner === owner && repeatable.has(prior.action) && !menu?.recording &&
          shortcut(input, area(), mac, menu) === prior.action) run(prior.action, false)
      return
    }
    const current = area()
    if (!current || input.isComposing) return
    if (current === 'home' && menu?.recording && record) {
      event.preventDefault()
      held.set(code, { owner })
      if (!isAutoRepeat) record(input)
      return
    }
    if (editing(input, current, menu)) return
    const bindings = menu?.shortcuts || defaults[Number(mac)]
    const command = bindings.command(input)
    const action = command || plain(input, current, mac, menu)
    if (!action) return
    event.preventDefault()
    // A repeat first seen after a focus change doesn't own a Settings edit.
    if (isAutoRepeat && menu?.settingsRoot) {
      held.set(code, { owner, passRelease: true })
      return
    }
    held.set(code, { owner, action, context: menu?.inputContext })
    if (!isAutoRepeat || repeatable.has(action)) run(action, Boolean(command))
  })
}

module.exports = { shortcut, routeKeys }
