'use strict'
const { EventEmitter, once } = require('node:events')
const assert = require('node:assert/strict')
const { read } = require('./renderer.cjs')
const { movable, watchDisplays } = require('../console/displays.cjs')
const { grant } = require('../runtime/assets.cjs')
const { createView, attachGame } = require('../runtime/view.cjs')
const { GameSession, deadline } = require('../runtime/session.cjs')

// Synthetic topology changes, real hidden window, views and running game.
// Never enumerate actual screens, change display settings or move a visible
// window. Keep desktop coordinates out of the test result.
async function verifyDisplays(desktop) {
  const { window, menu, live, toolbar } = desktop
  const { view, game } = live
  assert.ok(desktop.smoke && !window.isVisible() && !desktop.displays)
  const screen = new EventEmitter()
  const power = new EventEmitter()
  const move = movable()
  const before = window.getBounds()
  const workArea = { x: before.x + 40, y: before.y + 24, width: before.width - 88, height: before.height - 64 }
  screen.getAllDisplays = () => [{ workArea }]
  screen.getPrimaryDisplay = () => ({ workArea })
  const watcher = watchDisplays(desktop, screen, power)
  desktop.displays = watcher

  async function viewport(origin) {
    const { game: box, edge, zoom } = desktop.bounds()
    assert.deepEqual(view.getBounds(), box)
    assert.deepEqual(toolbar.view.getBounds(), edge)
    assert.ok(edge.x >= 0 && edge.x + edge.width <= box.width && edge.y + edge.height <= box.y + box.height)
    assert.equal(game.contents.getZoomMode(), 'isolated')
    assert.ok(Math.abs(game.contents.getZoomFactor() - zoom) <= .001,
      'Expected TV scale ' + zoom + ', got ' + game.contents.getZoomFactor())
    const current = await read(game.contents, async function displayFrame() {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return { document: performance.timeOrigin, width: innerWidth, height: innerHeight, active: !TeleOS.suspended }
    })
    assert.equal(current.document, origin)
    assert.ok(current.active && !game.contents.isAudioMuted() && menu.phase === 'playing')
    assert.ok(Math.abs(current.width - box.width / zoom) <= 1 && Math.abs(current.height - box.height / zoom) <= 1,
      'Guest resolution ' + current.width + 'x' + current.height + ' for ' + box.width + 'x' + box.height + ' at ' + zoom)
  }

  const origin = await read(game.contents, () => performance.timeOrigin)
  try {
    await viewport(origin)
    const result = await desktop.withSheet(async () => {
      screen.emit('display-removed')
      screen.emit('display-metrics-changed')
      watcher.settle()
      assert.equal(window.getBounds().width, before.width)
      return 'stale choice'
    })
    assert.equal(result, undefined)
    if (move) assert.equal(window.getBounds().width, workArea.width)
    else window.setSize(workArea.width, workArea.height)
    power.emit('resume')
    watcher.settle()
    await viewport(origin)
    if (move) window.setBounds(before)
    else window.setSize(before.width, before.height)
    Object.assign(workArea, before)
    screen.emit('display-added')
    watcher.settle()
    await viewport(origin)
    assert.equal(desktop.live, live)
    assert.equal(window.isVisible(), false)
    return move ? 'repositioned' : 'compositor'
  } finally {
    watcher.close()
    desktop.displays = undefined
  }
}

// A hidden non-offscreen renderer exercises the interactive compositor.
// Its first script must see the actual child view, without the parent's
// title bar or toolbar pixels. It needs no animation frames or sound.
async function firstLayout(desktop) {
  const metadata = { id: 'example.viewport', version: '1', entry: 'index.html',
    maxPlayers: 1, managed: true, viewportWidth: 640 }
  const html = '<!doctype html><script>window.start=[innerWidth,innerHeight,TeleOS.id,document.readyState]</script>'
  const access = grant(metadata, new Map([[metadata.entry, Buffer.from(html)]]))
  const view = createView({ metadata, access }, { offscreen: false, zoomFactor: 1.5 })
  const contents = view.webContents
  const game = new GameSession(contents, { metadata, access }, {})
  const retired = once(contents, 'destroyed')
  contents.setAudioMuted(true)
  try {
    attachGame(desktop.window, view, { x: 0, y: 28, width: 960, height: 540 })
    await game.load()
    assert.equal(contents.isOffscreen(), false)
    assert.deepEqual(await read(contents, () => window.start), [640, 360, metadata.id, 'loading'])
    assert.equal(contents.navigationHistory.canGoBack(), false)
  } finally {
    desktop.window.contentView.removeChildView(view)
    await game.close()
    await deadline(retired, 3000, 'Viewport fixture did not retire')
  }
}

async function verifyTV(desktop) {
  const { menu, live } = desktop
  const { contents, metadata } = live.game
  assert.equal(metadata.viewportWidth, 640)
  assert.ok(menu.settings.tvScale && desktop.bounds().zoom > 1)
  assert.ok(desktop.smoke && !desktop.window.isVisible())
  await firstLayout(desktop)
  // The offscreen backing may include title bar pixels before emulation
  // starts. Its first width must be correct even during that interval.
  const initial = await read(contents, () => window.firstSize)
  const { game: box, zoom } = desktop.bounds()
  assert.ok(Math.abs(initial[0] - box.width / zoom) <= 1)
  assert.ok([box.height, desktop.window.getContentSize()[1]].some(h => Math.abs(initial[1] - h / zoom) <= 1))
  await verifyDisplays(desktop)
  const before = await read(contents, () => [performance.timeOrigin, innerWidth, innerHeight])
  for (const enabled of [false, true]) {
    await desktop.home()
    await desktop.dispatch('settings')
    await desktop.dispatch('click-category-display')
    await desktop.dispatch('click-tvScale')
    assert.equal(menu.settings.tvScale, enabled)
    assert.equal(live.game.suspended, true)
    assert.ok(Math.abs(contents.getZoomFactor() - desktop.bounds().zoom) < .001)
    await desktop.dispatch('back')
    await desktop.dispatch('back')
    await desktop.dispatch('home')
    const after = await read(contents, async () => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return [performance.timeOrigin, innerWidth, innerHeight]
    })
    assert.equal(after[0], before[0])
    if (enabled) assert.deepEqual(after, before)
    else {
      const { game } = desktop.bounds()
      assert.deepEqual(after.slice(1), [game.width, game.height])
      assert.ok(after[1] > before[1] && after[2] > before[2])
    }
  }
}

module.exports = { verifyDisplays, verifyTV }
