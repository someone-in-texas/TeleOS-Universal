'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { parentFocused } = require('../src/host/file-dialogs.cjs')

function parent() {
  const events = new EventEmitter()
  return Object.assign(events, {
    focused: false, visible: true, minimized: false, destroyed: false, full: false,
    isFocused() { return this.focused },
    isVisible() { return this.visible },
    isMinimized() { return this.minimized },
    isDestroyed() { return this.destroyed },
    isFullScreen() { return this.full }
  })
}

test('HOST-04 a native picker can finish before its parent regains focus', async () => {
  const window = parent()
  window.focused = true
  assert.ok(await parentFocused(window))
  window.focused = false
  const pending = parentFocused(window)
  assert.equal(window.listenerCount('focus'), 1)
  window.focused = true
  window.emit('focus')
  assert.ok(await pending)
  assert.deepEqual(window.eventNames(), [])
})

test('HOST-04 do not request focus or accept a selection on another window or a late focus event', async () => {
  const window = parent()
  assert.equal(await parentFocused(window, 1), false)
  window.focused = true
  window.emit('focus')
  assert.deepEqual(window.eventNames(), [])
  window.focused = false
  const stale = parentFocused(window)
  window.focused = true
  window.emit('focus')
  window.focused = false
  window.emit('blur')
  assert.equal(await stale, false)
  assert.deepEqual(window.eventNames(), [])
})

test('HOST-02 interruptions during dialog dismissal invalidate the result and release listeners', async () => {
  for (const [event, key, value] of [
    ['closed', 'destroyed', true], ['hide', 'visible', false],
    ['minimize', 'minimized', true], ['enter-full-screen', 'full', true]
  ]) {
    const window = parent()
    const pending = parentFocused(window)
    window[key] = value
    window.emit(event)
    window.focused = true
    window.emit('focus')
    assert.equal(await pending, false, event)
    assert.equal(await parentFocused(window), false, event)
    assert.deepEqual(window.eventNames(), [])
  }
})
