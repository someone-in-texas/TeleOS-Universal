'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { read, until } = require('./renderer.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { games, pad } = require('./listing.cjs')

function player(desktop, changed) {
  const { controllers: { mode, service, hub }, menu, contents } = desktop
  assert.ok(desktop.smoke && mode === 'virtual' && hub.players[0].switchLayout)
  const set = (mask = 0, key = 2) => service.simulate('set', key, { mask })
  const tap = (bit, key) => { set(1 << bit, key); set(0, key) }
  const open = async (hold = false, updating = false) => {
    assert.equal(menu.layer.key, 'listing')
    await changed(function readyForPad() { return hub.now() >= hub.priority.desktopUntil })
    // Install and About share a row. A canceled transfer or a switch
    // to full screen can move focus to About. Move left on the pad.
    tap(13)
    if (updating) {
      // Play and Update share the first row. Left from About on the
      // next row lands on Update after a detail refresh.
      await changed(function updateActions() {
        return menu.pad && ['play', 'pkgUpdate'].includes(menu.layer?.focus)
      })
      if (menu.layer.focus === 'play') tap(14)
    }
    const row = updating ? 'pkgUpdate' : 'pkgInstall'
    await changed(function installRow() { return menu.pad && menu.layer?.focus === row })
    if (hold) set(2)
    else tap(1)
    await changed(function opened() { return menu.layer?.key === 'packagePad' && hub.consent })
    const start = performance.now()
    const prompt = hub.consent
    assert.equal(prompt.player, 0)
    assert.equal(prompt.phase, 'waiting')
    assert.equal(menu.layer.focus, 'back')
    await changed(function ready() { return menu.layer?.phase === 'armed' })
    assert.ok(performance.now() - start >= 190)
    assert.equal(prompt.phase, 'armed')
    assert.equal(prompt.install, false)
    return prompt
  }
  const right = async () => {
    tap(14)
    await changed(function selectInstall() { return menu.layer?.focus === 'padChoose' })
  }
  const confirm = async prompt => {
    await right()
    tap(1)
    await changed(function consumed() { return prompt.phase === 'consumed' })
    await menu.packages.finished
    assert.ok(!hub.consent && menu.layer?.key === 'listing')
  }
  const cancel = async prompt => {
    await changed(function canceled() { return !hub.consent && menu.layer?.key === 'listing' })
    assert.equal(prompt.phase, 'canceled')
    assert.ok(!desktop.capture.permitted())
  }
  return { hub, service, set, tap, open, right, confirm, cancel, contents }
}

async function controllerExport(desktop, { api, paint, changed }) {
  const { menu, storage } = desktop
  const { hub, service, set, tap, open, right, confirm, cancel, contents } = player(desktop, changed)
  const checks = menu.catalogChecks
  const count = api.requests.length
  const original = hub.players[0].token
  const keyboard = await open()
  await right()
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode: 'Z' })
  await cancel(keyboard)
  assert.equal(api.requests.length, count)
  assert.equal(menu.layer.focus, 'pkgInstall')
  const pointer = await open()
  const token = menu.layer.token
  await right()
  contents.sendInputEvent({ type: 'mouseMove', x: 80, y: 40, movementX: 65, movementY: 38 })
  await desktop.dispatch('motion')
  await wait(60)
  assert.ok(menu.pad && hub.consent === pointer && pointer.install)
  const press = { x: 3, y: 4, button: 'left', clickCount: 1 }
  contents.sendInputEvent({ type: 'mouseDown', ...press })
  await cancel(pointer)
  contents.sendInputEvent({ type: 'mouseUp', ...press })
  const wheel = await open()
  assert.notEqual(menu.layer.token, token)
  await read(contents, function staleWheel(id) { window.consoleMenu.press('padCancel-' + id) }, token)
  tap(3)
  await until(contents, function reviewingSource() {
    return document.querySelector('.byline')?.textContent.includes('Page 1')
  })
  assert.equal(hub.consent, wheel)
  contents.sendInputEvent({ type: 'mouseWheel', x: 80, y: 40, deltaY: 5, deltaX: 0, canScroll: true })
  await cancel(wheel)
  assert.equal(api.requests.length, count)
  const held = await open(true)
  assert.ok(hub.players[0].gate.waiting)
  set(2 | (1 << 14))
  set()
  await changed(function neutral() { return !hub.players[0].gate.waiting })
  assert.equal(menu.layer.focus, 'back')
  tap(14, 1)
  tap(0, 1)
  await wait(100)
  assert.ok(!held.install && !held.detail)
  await until(contents, function approveOnPad() {
    return document.querySelector('.description')?.textContent.includes('Player 1') &&
      document.activeElement?.dataset.id === 'back'
  })
  await paint(contents, 'padConfirm')
  tap(3)
  await changed(function details() { return menu.layer?.page === 0 })
  tap(14)
  await changed(function page() { return menu.layer?.page === 1 })
  await until(contents, function detailsPainted() {
    return document.querySelector('.byline')?.textContent.includes('Page 2')
  })
  await paint(contents, 'padSource')
  tap(3)
  await changed(function returned() { return menu.layer?.page === null })
  await right()
  // A simultaneous extra button cannot confirm. A second player can
  // still cancel the prompt without inheriting another player's grant.
  set(2 | (1 << 3))
  set()
  tap(1, 1)
  await cancel(held)
  assert.equal(api.requests.length, count)
  const prior = checks.reader
  let pass = 0, finalSignal
  checks.reader = (spec, signal) => {
    if (spec.kind !== 'shop' || ++pass !== 2) return prior(spec, signal)
    finalSignal = signal
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }
  const pending = await open()
  await right()
  tap(1)
  await changed(function waitingForSource() { return finalSignal })
  const folder = path.join(storage.controllerFolder(), pad.name)
  assert.deepEqual(fs.readdirSync(folder), [])
  service.simulate('detach', 2)
  await cancel(pending)
  await menu.packages.finished
  assert.ok(finalSignal.aborted && !fs.existsSync(folder) && !receipts(storage).has(pad.id))
  checks.reader = prior
  service.simulate('attach', 2, { switchLayout: true })
  await changed(function reconnected() { return hub.players[0]?.switchLayout && hub.players[0].token !== original })
  assert.ok(!hub.consent && !menu.packages.busy)
  const fresh = await open()
  await confirm(fresh)
  assert.equal(api.downloads.length, 0)
}

async function trustedExport(desktop, { changed, listing, paint }) {
  const { menu, storage } = desktop
  const { open, confirm, cancel, tap, contents } = player(desktop, changed)
  await listing(1)
  const first = await open()
  assert.ok(menu.layer.trusted && !menu.layer.pages.length)
  tap(5)
  await cancel(first)
  assert.ok(!receipts(storage).has(games[1].id))
  await desktop.display(true)
  const prompt = await open()
  assert.ok(menu.full && menu.pad)
  await paint(contents, 'padGame')
  await confirm(prompt)
  assert.ok(menu.games.some(game => game.id === games[1].id))
  assert.equal(receipts(storage).get(games[1].id).commit, games[1].commit)
  await desktop.display(false)
  await desktop.dispatch('home')
}

async function trustedUpdate(desktop, { changed, paint }) {
  const { open, confirm, contents } = player(desktop, changed)
  const prompt = await open(false, true)
  await until(contents, function updateVisible() {
    return document.querySelector('#panelTitle')?.textContent === 'Update this game?' &&
      document.querySelector('.byline')?.textContent.includes('v1.1 → v1.3') &&
      document.body.textContent.includes('Asks for Internet access at launch')
  })
  await paint(contents, 'padUpdate')
  await confirm(prompt)
}

async function trustedFolder(desktop, changed) {
  const { open, confirm, cancel, tap } = player(desktop, changed)
  const prompt = await open()
  assert.ok(desktop.menu.layer.trusted && !desktop.menu.layer.pages.length)
  tap(0)
  await cancel(prompt)
  await confirm(await open())
}

async function linkedUpdate(desktop, changed, paint) {
  const { open, confirm, contents } = player(desktop, changed)
  const prompt = await open(false, true)
  await until(contents, function updateVisible() {
    return document.querySelector('#panelTitle')?.textContent === 'Update this game?' &&
      document.querySelector('.byline')?.textContent.includes('4444444 → 5555555')
  })
  await paint(contents, 'linkedUpdate')
  await confirm(prompt)
}

module.exports = { player, controllerExport, trustedExport, trustedUpdate, trustedFolder, linkedUpdate }
