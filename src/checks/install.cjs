'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { read, until } = require('./renderer.cjs')
const { orbitID, orbitRoot, orbitSource } = require('../runtime/shops.cjs')
const { relayID, relayPrefix, gameLock } = require('../runtime/library.cjs')
const { readLocked } = require('../packages/files.cjs')
const { summary } = require('../console/history.cjs')

async function installExamples(desktop, paint) {
  const { menu, contents, storage, library, root } = desktop
  const send = key => desktop.dispatch(key)
  const store = menu.home.shops.findIndex(item => item.id === orbitID)
  const gameRoot = storage.cartridgeFolder()
  const padRoot = storage.controllerFolder()
  const home = path.join(process.env.TELEOS_PROBE_HOME, 'console-v1')
  assert.ok(desktop.smoke && store >= 0 && !desktop.live)
  assert.equal(gameRoot, path.join(home, 'MyCartridges'))
  assert.equal(padRoot, path.join(home, 'MyControllers'))
  const source = orbitSource(root)
  const open = async shelf => {
    await send('shop')
    await send('click-store-' + store)
    await send('shelf-' + shelf)
    await send('click-item-0')
    assert.equal(menu.layer.key, 'listing')
  }
  await open(0)
  await send('click-reviewShop')
  assert.equal(menu.layer.key, 'shopReview')
  const stale = menu.layer.review.key
  assert.equal(menu.layer.focus, 'back')
  assert.equal(await send('capture'), undefined)
  await desktop.background()
  assert.equal(menu.layer.key, 'listing')
  desktop.active = true
  desktop.present()
  await send('click-reviewShop')
  await desktop.display(false, true)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!menu.items.some(row => row.key === 'reviewShop'))
  await desktop.display(true)
  assert.equal(menu.layer.key, 'listing')
  assert.ok(!menu.items.some(row => row.key === 'reviewShop'))
  await desktop.display(false)
  await send('click-reviewShop')
  await desktop.dispatch('down', true)
  assert.equal(menu.layer.key, 'listing')
  await send('click-reviewShop')
  await send('click-' + stale)
  assert.equal(menu.layer.focus, 'back')
  await send('select')
  const initial = menu.home.starter ? ['owner', 'teleos.comet-run'] : ['owner']
  assert.deepEqual(fs.readdirSync(gameRoot).sort(), initial)
  const starters = library.copies.records()
  if (menu.home.starter) assert.equal(library.open('teleos.comet-run').reviewedStarter, true)

  // Another folder appears after preview. The installer cannot adopt it.
  const target = path.join(gameRoot, relayID)
  await send('click-reviewShop')
  fs.mkdirSync(target)
  await send('down')
  await send('select')
  assert.equal(menu.layer.key, 'problem')
  assert.deepEqual(fs.readdirSync(target), [])
  fs.rmdirSync(target)
  await send('back')

  await send('click-reviewShop')
  await until(contents, function approveGame() {
    return document.activeElement?.dataset.id === 'back' &&
      document.querySelector('[data-id^="installShop-"]')?.textContent.includes('Install Game')
  })
  await paint(contents, 'install')
  assert.equal(menu.view().shopMusic, null)
  await send('down')
  await send('select')
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.layer.focus, 'play')
  assert.deepEqual(menu.games.map(game => game.id), [relayID, library.bundled.id])
  assert.equal(menu.home.game.id, library.bundled.id)
  assert.deepEqual(fs.readdirSync(gameRoot).sort(), [...initial, relayID].sort())
  assert.deepEqual(library.copies.records(), starters)
  if (menu.home.starter) assert.equal(library.open('teleos.comet-run').reviewedStarter, true)
  const copied = readLocked(target, gameLock)
  for (const [name, bytes] of copied) {
    const key = ['LICENSE', 'NOTICE'].includes(name) ? name : relayPrefix + name
    assert.deepEqual(bytes, source.get(key))
    assert.equal(fs.lstatSync(path.join(target, name)).nlink, 1)
  }
  assert.ok(!menu.items.some(row => row.key === 'reviewShop'))
  await send('home')
  await open(2)
  await send('click-reviewShop')
  assert.equal(menu.layer.review.id, orbitID + '.pad')
  assert.equal(menu.layer.focus, 'back')
  await send('click-' + menu.layer.review.key)
  assert.equal(menu.layer.key, 'listing')
  const mapping = path.join(padRoot, 'Orbit Pad')
  assert.deepEqual(fs.readdirSync(mapping), ['Controller.xml'])
  assert.deepEqual(fs.readFileSync(path.join(mapping, 'Controller.xml')),
    source.get(orbitRoot + 'packages/Orbit Pad/Controller.xml'))
  assert.ok(menu.home.profiles.some(item => item.id === orbitID + '.pad'))
  assert.deepEqual(orbitSource(root), source)
  await send('home')
  desktop.toast('')
  desktop.present()
  return { open, target }
}

async function solve(desktop, { keys, paint }) {
  const { game } = desktop.live
  const { contents } = game
  await until(contents, function ready() {
    return document.querySelectorAll('.satellite').length === 3 && !TeleOS.suspended
  })
  for (const key of ['Return', 'Right', 'Return', 'Return', 'Right', 'Return', 'Return', 'Return']) keys(contents, key)
  await until(contents, function solved() {
    return document.querySelector('main.won') && document.querySelector('#turns').textContent === '6 turns' &&
      document.querySelectorAll('.satellite.lit').length === 3
  })
  await paint(contents, 'relay', desktop.bounds().game)
}

async function verifyInstall(desktop, helpers) {
  const { menu, contents, menus, library, toolbar } = desktop
  const { paint, changed } = helpers
  const { open, target } = await installExamples(desktop, paint)
  const first = library.bundled
  const send = key => desktop.dispatch(key)
  // Home from the shop lands on the first cover when no game is
  // suspended. Select the original bundled game one place to its right.
  assert.equal(menu.home.game.id, relayID)
  await until(contents, function firstCover() { return document.activeElement?.dataset.id === 'game' })
  await send('right')
  assert.equal(menu.home.game.id, first.id)
  await until(contents, function secondCover() {
    return document.activeElement?.dataset.id === 'game-1' && document.querySelector('.all b').textContent === '2' &&
      document.querySelector('.game.new img').naturalWidth > 0 && document.querySelectorAll('.game').length === 2
  })
  await paint(contents, 'shelf')
  await send('left')
  const second = await helpers.coverMenu(desktop, 1)
  assert.equal(second.getMenuItemById('log').enabled, !!first.hasLog)
  second.getMenuItemById('details').click()
  await changed(function details() { return menu.layer?.key === 'details' })
  assert.equal(menu.view().panel.title, first.title)
  await send('back')
  await send('library')
  await send('click-refresh')
  assert.equal(menu.layer.focus, 'libraryGame')
  await send('down')
  assert.equal(menu.contextGame.id, first.id)
  await until(contents, function listLoaded() {
    return document.activeElement?.dataset.id === 'libraryGame-1' &&
      document.querySelectorAll('[data-id^="libraryGame"]').length === 2
  })
  desktop.toast('')
  desktop.present()
  await paint(contents, 'library')
  await send('select')
  await send('click-play')
  const original = desktop.live.game.contents
  const partition = original.session
  assert.equal(desktop.live.revision.id, first.id)
  await read(original, function mark() { localStorage.setItem('smoke.check', 'original') })
  await desktop.home()
  const priorTime = summary(menu.history.entry(first)).total
  await open(0)
  await send('click-play')
  assert.equal(menu.layer.key, 'confirmSwitch')
  assert.equal(menu.layer.focus, 'back')
  await send('select')
  assert.equal(menu.layer.key, 'listing')
  assert.equal(menu.layer.focus, 'play')
  assert.equal(desktop.live.game.contents, original)
  assert.ok(!original.isDestroyed() && desktop.live.game.suspended)
  assert.equal(summary(menu.history.entry(first)).total, priorTime)
  await menus.perform('resume')
  assert.equal(menu.phase, 'playing')
  assert.equal(desktop.live.game.contents, original)
  await menus.perform('play-' + relayID)
  await until(contents, function confirm() {
    return document.activeElement?.dataset.id === 'back' && !!document.querySelector('[data-id="confirmSwitch"]')
  })
  await paint(contents, 'switchGame')
  // An extra file in this temporary installation leaves the running
  // title intact, even after Close & Play has been selected.
  const hidden = path.join(target, '.extra')
  fs.writeFileSync(hidden, 'changed', { flag: 'wx' })
  await send('click-confirmSwitch')
  assert.equal(menu.layer.key, 'problem')
  assert.equal(desktop.live.game.contents, original)
  assert.equal(fs.readFileSync(hidden, 'utf8'), 'changed')
  fs.unlinkSync(hidden)
  await send('back')
  await menus.perform('play-' + relayID)
  assert.equal(menu.layer.focus, 'back')
  await send('down')
  await send('select')
  assert.ok(original.isDestroyed())
  assert.equal(menu.phase, 'playing')
  assert.equal(desktop.live.revision.id, relayID)
  const relay = desktop.live.game.contents
  assert.notEqual(relay.session, partition)
  assert.equal(await read(relay, function separate() {
    const clean = !localStorage.getItem('smoke.check')
    localStorage.setItem('smoke.check', 'second')
    return clean
  }), true)
  await solve(desktop, helpers)
  await desktop.home()
  assert.equal(menu.suspendedID, relayID)
  assert.equal(menu.games[0].id, relayID)
  assert.ok(summary(menu.history.entry(menu.home.game)).total > 0)
  await send('right')
  await menus.perform('log')
  assert.equal(desktop.log.cartridge.metadata.id, first.id)
  await until(toolbar.contents, function readerOffersPlay() {
    return !document.getElementById('play').hidden && document.getElementById('play').textContent.endsWith('Play')
  })
  await toolbar.activate('play')
  assert.equal(menu.layer.key, 'confirmSwitch')
  assert.equal(menu.contextGame.id, first.id)
  await send('click-confirmSwitch')
  assert.ok(relay.isDestroyed())
  assert.equal(desktop.live.game.contents.session, partition)
  assert.equal(await read(desktop.live.game.contents, function preserved() {
    return localStorage.getItem('smoke.check')
  }), 'original')
  await desktop.stop()
  assert.equal(desktop.live, null)
  return { localInstall: true, xmlOnly: true, gameSwitch: true, relayTurns: 6 }
}

module.exports = { verifyInstall }
