'use strict'
const { setTimeout: wait } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { read } = require('./renderer.cjs')

async function editing(guest, isLog = false) {
  const { contents } = guest
  const messages = []
  const report = (_event, ...args) => messages.push(args)
  contents.ipc.on('document:editing', report)
  async function change(fn, expected) {
    await read(contents, fn)
    const end = Date.now() + 2500
    while (guest.editing !== expected && Date.now() < end) await wait(15)
    assert.equal(guest.editing, expected, fn.name)
  }
  // The hidden smoke window has no OS focus. Let Chromium produce real
  // focus events here without activating an application on the desktop.
  assert.ok(process.argv.includes('--smoke') && contents.isOffscreen())
  assert.ok(contents.debugger.isAttached())
  try {
    await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await change(function password() {
      const test = document.createElement('input')
      test.id = 'focus-test'
      test.type = 'password'
      document.body.append(test)
      test.focus()
    }, true)
    if (isLog) {
      for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Escape' })
      await wait(80)
      assert.ok(!guest.closed)
    }
    await change(function readOnly() { document.getElementById('focus-test').readOnly = true }, false)
    await change(function editable() { document.getElementById('focus-test').readOnly = false }, true)
    await change(function removed() { document.getElementById('focus-test').remove() }, false)
    await change(function shadow() {
      const host = document.createElement('div')
      host.id = 'focus-host'
      document.body.append(host)
      const parent = document.createElement('div')
      host.attachShadow({ mode: 'open' }).append(parent)
      const inner = parent.attachShadow({ mode: 'open' })
      const box = document.createElement('textarea')
      inner.append(box, document.createElement('button'))
      box.focus()
    }, true)
    await change(function inside() {
      document.getElementById('focus-host').shadowRoot.firstChild.shadowRoot.lastChild.focus()
    }, false)
    await change(function role() {
      document.getElementById('focus-host').shadowRoot.firstChild.shadowRoot.lastChild.setAttribute('role', 'textbox')
    }, true)
    await change(function outerRemoved() { document.getElementById('focus-host').remove() }, false)
    assert.deepEqual(messages, [[true], [false], [true], [false], [true], [false], [true], [false]])
  } finally {
    contents.ipc.off('document:editing', report)
    if (!contents.isDestroyed() && contents.debugger.isAttached()) {
      await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false })
    }
  }
}
module.exports = { editing }
