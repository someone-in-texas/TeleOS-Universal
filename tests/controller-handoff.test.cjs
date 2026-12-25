'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { Controllers } = require('../src/console/controllers.cjs')

function fixture() {
  const game = { id: 'example.sample', title: 'Sample', hasLog: true }
  const menu = new ConsoleMenu({ game, profiles: [] }, { values: {}, write() {} }, 'linux-arm64')
  const desktop = { active: true, ready: true, menu, present() {}, toast() {} }
  const controllers = new Controllers(desktop)
  controllers.hub.connect({ token: 1, key: 1 })
  controllers.hub.connect({ token: 2, key: 2 })
  menu.point('gallery')
  menu.show('details')
  const actions = []
  desktop.log = { reader: { handle(key) { actions.push(key); desktop.log = null } } }
  return { desktop, menu, controllers, actions }
}

test('PAD-09 and LOG-01 Home from a player hint leaves the log for the requested seat', async () => {
  const { desktop, menu, controllers, actions } = fixture()
  await controllers.action('order', 1, 2)
  assert.deepEqual(actions, ['home'])
  assert.equal(desktop.log, null)
  assert.equal(menu.layer.key, 'order')
  assert.equal(menu.layer.focus, 'seat-1')
  menu.action('back', true)
  assert.equal(menu.layer.key, 'controllers')
  menu.action('back', true)
  assert.equal(menu.layer, undefined)
  assert.equal(menu.focus, 'gallery')
})

test('LOG-01 shoulders navigate the reader even with a shop under it', async () => {
  const { desktop, menu, controllers } = fixture()
  menu.show('shop')
  assert.equal(menu.browsing, true)
  const received = []
  desktop.dispatch = key => received.push(key)
  for (const key of ['previous', 'next']) await controllers.action(key, 1, 2)
  assert.deepEqual(received, ['left', 'right'])
  desktop.log = null
  for (const key of ['previous', 'next']) await controllers.action(key, 1, 2)
  assert.deepEqual(received.slice(2), ['previous', 'next'])
})

test('PAD-09 recheck the window and connection after dismissing the reader', async () => {
  for (const interruption of ['replace', 'inactive', 'sheet', 'transition', 'quit', 'newLog', 'review']) {
    const { desktop, menu, controllers, actions } = fixture()
    const opening = controllers.action('order', 1, 2)
    assert.deepEqual(actions, ['home'])
    if (interruption === 'replace') {
      controllers.hub.disconnect(2)
      controllers.hub.connect({ token: 3, key: 2 })
      assert.equal(controllers.hub.players[1].token, 3)
    }
    if (interruption === 'inactive') desktop.active = false
    if (interruption === 'sheet') desktop.sheetOpen = true
    if (interruption === 'transition') desktop.transitioning = true
    if (interruption === 'quit') desktop.ending = true
    if (interruption === 'newLog') desktop.log = { reader: {} }
    if (interruption === 'review') menu.show('power')
    await opening
    assert.equal(menu.layer.key, interruption === 'review' ? 'power' : 'details', interruption)
  }
})
