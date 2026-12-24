'use strict'
const { app } = require('electron')
const assert = require('node:assert/strict')
const path = require('node:path')
const { read, until } = require('./renderer.cjs')
const { pad } = require('./pads.cjs')
const { project } = require('../packages/project.cjs')
const { portableRoot } = require('../host/portable.cjs')

async function turnWithPad(desktop, game) {
  const { contents } = game
  const { service, mode, hub } = desktop.controllers
  const virtual = mode === 'virtual'
  const example = pad('Test Controller')
  const send = async (down = false) => {
    if (virtual) return service.simulate('set', 2, { mask: Number(down) })
    example.buttons[0] = Number(down)
    await game.input([example, null, null, null])
  }
  if (virtual) assert.ok(hub.players[0].switchLayout)
  await send()
  await until(contents, function padPresent() {
    const pad = navigator.getGamepads()[0]
    return pad && document.getElementById('help').textContent.includes('D-pad') && !pad.buttons.some(b => b.pressed)
  })
  // The game intentionally discards held input across a Home transition.
  // Let its poll loop consume a neutral frame before pressing the button.
  await read(contents, async function neutralFrame() {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  await send(true)
  await until(contents, function bottomPressed() { return navigator.getGamepads()[0]?.buttons[0].pressed })
  await until(contents, function singleTurn() { return document.getElementById('turns').textContent === '1 turn' })
  await send()
  await until(contents, function released() { return !navigator.getGamepads()[0].buttons[0].pressed })
  if (virtual) service.simulate('detach', 2)
  else await game.input([null, null, null, null])
  await until(contents, function unplugged() {
    return !navigator.getGamepads()[0] && document.body.dataset.state === 'paused'
  })
  if (virtual) service.simulate('attach', 2, { switchLayout: true })
  else await send()
  await until(contents, function restored() {
    return document.getElementById('help').textContent.includes('D-pad') && navigator.getGamepads()[0] &&
      document.body.dataset.state === 'paused'
  })
}

// Only the checkout smoke launcher creates this offline project. It lives
// alongside the disposable store. No selected path or project from a player.
async function verifyStarter(desktop, { keys, paint }) {
  if (portableRoot(app.getAppPath())) return {}
  const { menu, storage, gamesManager: manager, library } = desktop
  const temp = app.getPath('temp')
  assert.ok(desktop.smoke && !desktop.live && !manager.choose && !menu.layer && !menu.full)
  assert.equal(path.dirname(path.dirname(storage.cartridgeFolder())), temp)
  const folder = path.join(temp, 'Author', 'MyCartridges', 'Harbor Lights')
  const current = () => project(folder).fingerprint
  const expected = process.env.TELEOS_STARTER_CHECK
  assert.match(expected, /^[0-9a-f]{64}$/)
  assert.equal(current(), expected)
  const before = menu.games.length
  const send = key => desktop.dispatch(key)
  manager.choose = () => desktop.withSheet(async () => ({ filePaths: [folder], canceled: false }))
  try {
    await send('add')
    await send('click-manual')
    await send('click-chooseGame')
    assert.equal(menu.layer.key, 'localReview')
    assert.equal(menu.layer.focus, 'back')
    assert.equal(menu.layer.review.fingerprint, expected)
    const { id } = menu.layer.review
    assert.match(id, /^personal\.game\.p-harbor-lights-[0-9a-f]{32}$/)
    await send('click-' + menu.layer.action)
    assert.equal(menu.contextGame.id, id)
    await send('select')
    const { game } = desktop.live
    const { contents } = game
    assert.deepEqual(await read(contents, function opened() {
      return [TeleOS.id, TeleOS.maxPlayers, location.protocol, document.title, document.querySelectorAll('.tile').length,
        !!window.require, !!window.process, document.activeElement === document.querySelectorAll('.tile')[6]]
    }), [id, 1, 'teleos:', 'Harbor Lights', 15, false, false, true])
    await paint(contents, 'starter', desktop.live.view.getBounds())
    keys(contents, 'Return')
    await until(contents, function beamMoved() { return document.querySelectorAll('.lit').length === 3 })
    await desktop.home()
    assert.equal(menu.suspendedID, id)
    await send('select')
    assert.equal(desktop.live.game, game)
    assert.equal(await read(contents, function preserved() { return document.getElementById('turns').textContent }), '1 turn')
    keys(contents, 'R')
    await until(contents, function reset() { return document.getElementById('turns').textContent === '0 turns' })
    await turnWithPad(desktop, game)
    keys(contents, 'Return')
    await until(contents, function ready() { return document.body.dataset.state === 'playing' })
    keys(contents, 'Right')
    keys(contents, 'Right')
    keys(contents, 'Return')
    await until(contents, function lit() { return document.body.dataset.state === 'won' })
    await paint(contents, 'beacon', desktop.live.view.getBounds())

    // Solve two more routes with pointer actions. Only press visible
    // controls. Never call a game function or rewrite its internal state.
    for (const route of [[0, 0, 0, 1, 2, 2, 12, 13, 14, 14, 14],
      [10, 11, 11, 11, 1, 1, 2, 2, 2, 7, 12, 8, 3, 3, 4, 4, 4]]) {
      const solved = await read(contents, function another(route) {
        document.getElementById('next').click()
        const tiles = document.querySelectorAll('.tile')
        for (const i of route) tiles[i].click()
        return document.body.dataset.state
      }, route)
      assert.equal(solved, 'won')
    }
    keys(contents, 'Return')
    await until(contents, function replay() {
      return document.getElementById('level').textContent === 'Round 1 / 3' && document.body.dataset.state === 'playing'
    })
    await desktop.stop()
    await send('details')
    await send('click-forgetGame')
    assert.equal(menu.layer.focus, 'back')
    await send('click-' + menu.layer.action)
    assert.equal(menu.games.length, before)
    assert.deepEqual(library.local.records(), [])
    assert.equal(current(), expected)
    return { starterRounds: 3, starterReconnect: true }
  } finally { manager.choose = null }
}

module.exports = { verifyStarter }
