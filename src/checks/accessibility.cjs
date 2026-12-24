'use strict'
const assert = require('node:assert/strict')
const { entry } = require('../console/protocol.cjs')
const { read } = require('./renderer.cjs')

function has(node, name, value) {
  return node.properties?.some(property => property.name === name && property.value?.value === value)
}

// Only a temporary Home window is inspected. Discard the tree in memory.
// No OS accessibility permission or connection to assistive software.
async function inspect(contents, task) {
  assert.ok(process.argv.includes('--smoke') && contents.isOffscreen() && !contents.session.isPersistent())
  assert.equal(contents.getURL(), entry)
  const client = contents.debugger
  client.attach('1.3')
  try {
    await client.sendCommand('Accessibility.enable')
    const { nodes } = await client.sendCommand('Accessibility.getFullAXTree')
    assert.equal(contents.getURL(), entry)
    await task(nodes.filter(node => !node.ignored))
  } finally {
    if (client.isAttached()) client.detach()
  }
}

async function accessibleHome(contents, state, title) {
  await inspect(contents, nodes => {
    const buttons = nodes.filter(n => n.role.value === 'button')
    const focused = buttons.filter(n => has(n, 'focused', true))
    const available = nodes.some(n => n.role.value === 'main' && n.name?.value === 'Home')
    const dialogs = nodes.filter(n => n.role.value === 'dialog')
    assert.ok(buttons.every(n => n.name?.value.trim()), 'Unnamed control on ' + state)
    assert.equal(focused.length, 1, 'Expected one focused button on ' + state)
    const name = focused[0].name.value
    if (['details', 'settings'].includes(state)) {
      assert.ok(!available && dialogs.length === 1 && has(dialogs[0], 'modal', true), 'Panel must own the page')
      assert.ok(!buttons.some(n => n.name.value.startsWith('Add Game')), 'Shelf still available behind panel')
      assert.equal(dialogs[0].name.value, title)
      assert.ok(name.startsWith(state === 'details' ? 'Play' : 'Home music'), 'Check initial panel action')
    } else {
      assert.ok(available && !dialogs.length)
      assert.ok(nodes.some(n => n.role.value === 'heading' && n.name?.value === title))
      assert.ok(nodes.some(n => n.role.value === 'status' && has(n, 'live', 'polite') && has(n, 'atomic', true)))
      assert.ok(buttons.some(n => n.name.value === 'Add Game'))
      assert.ok(name.startsWith(title + ', '), 'Focused cover should name the selected game')
      assert.equal(name.includes('Suspended'), state === 'paused' || state === 'updated')
      assert.equal(name.includes(', Updated'), state === 'updated')
      assert.equal(name.includes('New, never played'), state === 'home')
    }
  })
}

async function panelControls(contents, scene) {
  if (contents.getURL() !== entry) return
  const visible = await read(contents, function dialog() { return !document.getElementById('layer').hidden })
  if (!visible) return
  await inspect(contents, nodes => {
    const dialogs = nodes.filter(n => n.role.value === 'dialog')
    const controls = nodes.filter(n => ['button', 'textbox', 'checkbox', 'togglebutton'].includes(n.role.value))
    assert.ok(dialogs.length === 1 && dialogs[0].name?.value.trim() && has(dialogs[0], 'modal', true),
      'Missing dialog title on ' + scene)
    assert.ok(!nodes.some(n => n.role.value === 'main'), 'Background accessible on ' + scene)
    assert.ok(controls.length > 0 && controls.every(n => n.name?.value.trim() && !/^[‹›×]$/.test(n.name.value)),
      'Unnamed control on ' + scene)
    assert.equal(controls.filter(n => has(n, 'focused', true)).length, 1, 'Missing active control on ' + scene)
  })
}

async function quietHeader(desktop) {
  const { contents } = desktop
  await read(contents, function observeAnnouncements() {
    window.announced = 0
    window.monitor = new MutationObserver(() => window.announced++)
    for (const area of document.querySelectorAll('.heading, #message')) {
      window.monitor.observe(area, { subtree: true, characterData: true, childList: true })
    }
  })
  desktop.present()
  desktop.present()
  const changes = await read(contents, async function changes() {
    await new Promise(requestAnimationFrame)
    window.monitor.disconnect()
    const count = window.announced
    delete window.monitor
    delete window.announced
    return count
  })
  assert.equal(changes, 0, 'An unchanged view repeated a live announcement')
}

module.exports = { accessibleHome, panelControls, quietHeader }
