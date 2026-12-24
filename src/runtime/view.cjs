'use strict'
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { WebContentsView, session } = require('electron')
const { storeID, options } = require('./session.cjs')
const { preferences, denyCapabilities } = require('../host/isolation.cjs')
const { consume } = require('./package.cjs')
const { connect } = require('./network.cjs')

const restricted = new WeakSet()
const active = new WeakSet()

function createView(cartridge, { reader = false, storage, permission, zoomFactor = 1,
  offscreen = process.argv.includes('--smoke') } = {}) {
  const { access, metadata } = cartridge
  const online = consume(cartridge, permission) && !reader
  const key = reader ? 'log-' + randomUUID() : 'game-' + storeID(metadata.id)
  const profile = !reader && storage ? storage.gameFolder(metadata.id) : undefined
  const partition = profile ? session.fromPath(profile, { cache: false }) : session.fromPartition(key, { cache: false })
  if (active.has(partition)) throw new Error('Game already open')
  if (!restricted.has(partition)) {
    denyCapabilities(partition, profile)
    restricted.add(partition)
  }
  partition.enableNetworkEmulation({ offline: true })
  const entry = access.lookup(access.entry)
  const blocked = url => reader && access.lookup(url) === entry
  const local = details => access.allow(details) && !(details.resourceType === 'mainFrame' && blocked(details.url))
  partition.webRequest.onBeforeRequest((details, done) => done({ cancel: !local(details) }))
  const prefs = preferences(partition, path.join(__dirname, reader ? 'reader-preload.cjs' : 'game-preload.cjs'))
  if (!reader) {
    const settings = encodeURIComponent(JSON.stringify(options(metadata, false)))
    prefs.additionalArguments = ['--teleos-options=' + settings]
  }
  // Give the first document the requested scale. Chromium's default
  // origin zoom can reset a pre-navigation change or leak across relaunch.
  const view = new WebContentsView({ webPreferences: { ...prefs, zoomMode: 'isolated', zoomFactor, offscreen,
    backgroundThrottling: !offscreen, autoplayPolicy: 'no-user-gesture-required' } })
  const contents = view.webContents
  active.add(partition)
  let disconnect
  contents.once('destroyed', () => {
    // A persistent partition can outlive its view. Retire the request
    // handlers and deny new work before another launch can reuse it.
    partition.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }))
    disconnect?.()
    if (online) {
      partition.enableNetworkEmulation({ offline: true })
      partition.closeAllConnections().catch(() => {})
    }
    partition.protocol.unhandle('teleos')
    active.delete(partition)
  })
  try {
    partition.protocol.handle('teleos', request => access.serve(request, online))
    if (online) {
      disconnect = connect(partition, contents, access, local, host => partition.resolveHost(host))
      if (!process.argv.includes('--smoke')) partition.disableNetworkEmulation()
    }
  } catch (error) {
    contents.close({ waitForBeforeUnload: false })
    throw error
  }
  contents.once('dom-ready', () => {
    // The file chooser guard loads a host-owned blank document first.
    // Commit the actual compositor scale here so the cartridge's first
    // inline script sees it, even when the requested zoom was already set.
    if (!contents.isDestroyed() && contents.getURL() === 'about:blank') {
      contents.setZoomFactor(contents.getZoomFactor())
    }
  })
  if (offscreen && contents.isOffscreen()) contents.startPainting()
  view.setBackgroundColor('#101924')
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  contents.on('will-frame-navigate', event => {
    if (!event.isMainFrame || !access.document(event.url) || blocked(event.url)) event.preventDefault()
  })
  contents.on('will-redirect', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  return view
}

const observed = new WeakSet()

function fitView(view, bounds) {
  const current = view.getBounds()
  if (Object.keys(bounds).every(key => bounds[key] === current[key])) return
  view.setBounds(bounds)
  // Electron sizes offscreen backing surfaces to the parent window.
  // Keep the test viewport at the interactive view's actual CSS size.
  const contents = view.webContents
  if (!contents.isOffscreen()) return
  // The native emulation call needs a live compositor. Initial layout
  // happens before loadURL, when no such renderer exists yet.
  const update = () => {
    if (contents.isDestroyed() || !contents.getURL() || contents.isLoadingMainFrame()) return
    const { width, height } = view.getBounds()
    contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width, height },
      viewPosition: { x: 0, y: 0 }, viewSize: { width, height }, deviceScaleFactor: 0, scale: 1 })
  }
  if (!observed.has(view)) {
    observed.add(view)
    // did-finish-load can still report a loading main frame. Wait for
    // the compositor to finish before sizing the offscreen viewport.
    contents.on('did-stop-loading', update)
  }
  update()
}

function attachGame(window, view, bounds) {
  // Keep Home above the new game during startup. An already hidden child
  // can reach its first script with a zero-size interactive viewport.
  window.contentView.addChildView(view, 0)
  fitView(view, bounds)
  view.setVisible(false)
}

module.exports = { createView, fitView, attachGame }
