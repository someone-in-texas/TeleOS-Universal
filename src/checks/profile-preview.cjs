'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const { app } = require('electron')
const { read, until } = require('./renderer.cjs')

// Exercise the actual shelf without launching any game from a custom export.
// Only the built-in empty example needs to play the fixed personal test game.
async function verifyProfile(desktop) {
  const { contents, menu, library } = desktop
  const { bundledGames, profiles, shops, profilePreview } = menu.home
  const home = process.env.TELEOS_PROBE_HOME
  const dispatch = key => desktop.dispatch(key)
  assert.equal(app.getPath('temp'), home)
  assert.equal(app.getPath('sessionData'), path.join(home, 'console-v1', 'games'))
  assert.ok(contents.isOffscreen() && !contents.session.isPersistent())
  assert.equal(await read(contents, function isolated() {
    return ['require', 'process', 'Buffer', 'ipcRenderer', 'TeleOS'].every(key => !(key in window))
  }), true)
  if (menu.mac) {
    await until(contents, function welcome() { return document.activeElement.dataset.id === 'continue' })
    await dispatch('select')
  }
  await until(contents, function shelf() {
    return !document.querySelector('#home').inert && ['game', 'add'].includes(document.activeElement.dataset.id)
  })
  const games = menu.games
  assert.equal(games.length, bundledGames.length)
  assert.equal(menu.focus, games.length ? 'game' : 'add')
  if (games.length) {
    const first = games[0]
    const { requestMark } = require('../console/storage.cjs')
    assert.equal(menu.view().status.unread, false)
    assert.deepEqual(await requestMark(home, first.id), { status: 0 })
    await until(contents, function unread() { return !document.querySelector('.unread').hidden })
    assert.deepEqual(menu.history.status(first), { unplayed: true, unread: true })
    assert.deepEqual(menu.games.map(game => game.id), games.map(game => game.id))
  }
  assert.deepEqual(await read(contents, function cards() {
    return Array.from(document.querySelectorAll('.shelf button'), node => [node.dataset.id, node.title])
  }), menu.cards.map((key, index) => [key, games[index]?.title ?? 'Add Game']))
  for (const [index, game] of games.entries()) {
    assert.equal(library.open(game.id).metadata.id, game.id)
    assert.equal(menu.contextGame.id, game.id)
    if (index === games.length - 1) {
      await dispatch('details')
      assert.equal(menu.view().panel.title, game.title)
      await dispatch('back')
    }
    await dispatch('right')
  }
  await until(contents, function adding() {
    return document.activeElement.dataset.id === 'add' && document.getElementById('title').textContent === 'Add Game' &&
      document.querySelector('.meta').hidden && document.querySelector('[data-action=details]').hidden
  })
  function press(keyCode) {
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode })
  }
  press('Return')
  await until(contents, function add() { return !!document.querySelector('[data-panel="add"]') })
  await dispatch('back')
  await dispatch('library')
  const first = games.length ? 'libraryGame' : 'add'
  assert.equal(menu.layer.focus, first)
  const order = menu.order
  press('Down')
  await until(contents, function secondRow() {
    return document.querySelectorAll('[data-panel="library"] .choice')[1] === document.activeElement
  })
  press('Right')
  await until(contents, function sorted() {
    return document.querySelector('[data-panel="library"] .choice') === document.activeElement
  })
  assert.notEqual(menu.order, order)
  assert.equal(menu.layer.focus, first)
  await dispatch('click-refresh')
  assert.equal(menu.layer.key, 'library')
  await dispatch('back')
  const firstGame = !games.length && profiles.length === 1 && profiles[0].id === 'example.keys' && !shops.length
  if (firstGame) {
    await require('./local-games.cjs').verifyPersonal(desktop, home, async () => {})
    await until(contents, function emptyAgain() {
      return document.activeElement.dataset.id === 'add' && !document.querySelector('.game') &&
        document.querySelector('.all b').textContent === '0'
    })
  }
  assert.ok(!desktop.live && !menu.layer)
  return { bundle: profilePreview, games: games.length, profiles: profiles.length, shops: shops.length,
    theme: menu.view().theme, temporaryRoot: true, isolated: true, navigation: true, firstGame }
}

module.exports = { verifyProfile }
