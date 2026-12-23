'use strict'
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { app, BaseWindow, WebContentsView, session } = require('electron')
const { openCartridge } = require('./cartridge.cjs')
const { GameSession, storeID, options } = require('./session.cjs')
const { preferences, denyCapabilities } = require('../host/isolation.cjs')

const restricted = new WeakSet()

function createView(cartridge, reader = false) {
  const { access, metadata } = cartridge
  const key = reader ? 'log-' + randomUUID() : 'game-' + storeID(metadata.id)
  const partition = session.fromPartition(key, { cache: false })
  if (!restricted.has(partition)) {
    denyCapabilities(partition)
    restricted.add(partition)
  }
  partition.webRequest.onBeforeRequest((details, done) => done({ cancel: !access.allow(details) }))
  partition.protocol.handle('teleos', access.serve)
  const prefs = preferences(partition, reader ? undefined : path.join(__dirname, 'game-preload.cjs'))
  if (!reader) {
    const settings = encodeURIComponent(JSON.stringify(options(metadata, false)))
    prefs.additionalArguments = ['--teleos-options=' + settings]
  }
  const smoke = process.argv.includes('--smoke')
  const view = new WebContentsView({ webPreferences: { ...prefs, offscreen: smoke,
    backgroundThrottling: !smoke, autoplayPolicy: 'no-user-gesture-required' } })
  const contents = view.webContents
  if (smoke && contents.isOffscreen()) contents.startPainting()
  view.setBackgroundColor('#101924')
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  contents.on('will-frame-navigate', event => {
    if (!event.isMainFrame || !access.document(event.url)) event.preventDefault()
  })
  contents.on('will-redirect', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.on('destroyed', () => {
    partition.protocol.unhandle('teleos')
    partition.webRequest.onBeforeRequest(null)
  })
  return view
}

async function play(target, smoke, fail) {
  const cartridge = openCartridge(app.getAppPath(), target.id)
  const window = new BaseWindow({ title: cartridge.metadata.title + ' · TeleOS Universal',
    show: false, width: 1152, height: 680, minWidth: 850, minHeight: 510, backgroundColor: '#101924' })
  const view = createView(cartridge)
  const contents = view.webContents
  window.contentView.addChildView(view)
  const resize = () => {
    const [width, height] = window.getContentSize()
    view.setBounds({ x: 0, y: 0, width, height })
  }
  resize()
  window.on('resize', resize)
  const players = []
  const game = new GameSession(contents, cartridge, {
    players: smoke ? count => players.push(count) : undefined,
    home: () => window.minimize(),
    failure: fail
  })
  let quitting = false
  window.on('close', event => {
    event.preventDefault()
    if (quitting) return
    quitting = true
    game.close().then(() => window.destroy()).catch(fail)
  })
  window.once('closed', () => game.close())
  window.on('enter-full-screen', () => game.displayMode(true).catch(fail))
  window.on('leave-full-screen', () => game.displayMode(false).catch(fail))
  if (!smoke) {
    window.on('blur', () => game.suspend().catch(fail))
    window.on('focus', () => game.resume().catch(fail))
  }
  await game.load()
  if (!smoke) {
    window.show()
    contents.focus()
    return
  }
  const persistent = contents.session.isPersistent()
  const result = await require('./verify.cjs').verify(game, players, { window, view, cartridge, createView })
  console.log('TELEOS_GAME ' + JSON.stringify({ ...result, target: target.id, persistent }))
  window.close()
}

module.exports = { createView, play }
