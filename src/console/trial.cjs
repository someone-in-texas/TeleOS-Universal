'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { grant } = require('../runtime/assets.cjs')
const { GameSession, deadline } = require('../runtime/session.cjs')
const { saveContract } = require('../packages/cartridge.cjs')
const { sha } = require('../saves/store.cjs')
const service = require('../../vendor/contract/saves/v1/SaveService.js')
const { detachView, showView } = require('./window.cjs')

// A real game session on the v1 bridge. Its save service has only memory,
// never a path to a profile, installed game, export or backup.
function disposable() {
  const bytes = new Map()
  const run = service({ sha, uuid: randomUUID, now: () => new Date().toISOString(), free: () => 64 * 1024 ** 2,
    read: key => bytes.get(key) ?? null,
    write(key, value) {
      if (value === null) bytes.delete(key)
      else bytes.set(key, value)
      return true
    }
  })
  const id = 'teleos.trial-' + randomUUID()
  const metadata = { id, entry: 'index.html', maxPlayers: 1, panel: false, managed: true, windowedOnly: false }
  const assets = new Map(['index.html', 'sky.css', 'trail.js'].map(name =>
    [name, fs.readFileSync(path.join(__dirname, 'trial', name))]))
  const c = saveContract({ id, info: { title: 'Star Trail', version: '1.0.0' },
    portable: { model: 'independent', slots: 1, schema: 1 } }, Buffer.from(JSON.stringify({
    type: 'object', properties: { stars: { type: 'integer', minimum: 1, maximum: 3 } },
    required: ['stars'], additionalProperties: false
  })))
  return { cartridge: { metadata, access: grant(metadata, assets) },
    saves: { store: { run }, c: { ...c, source: 'bundle' } }, discard: () => bytes.clear() }
}

class StarTrail {
  constructor(host, actions) {
    const { createView } = require('../runtime/view.cjs')
    const { cartridge, saves, discard } = disposable()
    this.host = host
    this.discard = discard
    // No storage or network permission. A fresh identity selects an
    // independent nonpersistent partition on every run.
    this.view = createView(cartridge, { offscreen: host.smoke })
    const contents = this.view.webContents
    try {
      this.game = new GameSession(contents, cartridge, { saves, failure: actions.failure,
        home: actions.home, saveWarning: actions.failure, closeTimeout: actions.failure })
      this.view.setVisible(false)
      host.window.contentView.addChildView(this.view)
      this.resize()
      host.bindKeys(contents, 'game', () => this.visible)
      contents.on('before-input-event', (event, input) => {
        if (input.code === 'Escape' && input.type === 'keyDown' && this.visible && !input.isAutoRepeat) {
          event.preventDefault()
          actions.cancel()
        }
      })
    } catch (error) {
      detachView(host.window, this.view)
      contents.close({ waitForBeforeUnload: false })
      discard()
      throw error
    }
  }

  resize() {
    const [width, height] = this.host.window.getContentSize()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  show(visible) {
    if (this.closed || this.game.contents.isDestroyed()) return
    this.visible = visible
    showView(this.host, this.view, visible)
    if (visible) this.game.contents.focus()
  }

  async start() {
    const { game } = this
    // The bridge requires a sandboxed, context-isolated main frame.
    // Check the permission boundary directly. navigator.onLine can describe
    // the physical interface even in an offline Electron partition.
    if (game.contents.session.isPersistent() || game.access.allow({
      url: 'https://example.invalid/', method: 'GET', resourceType: 'xhr'
    })) throw new Error('Unexpected permissions for the trial')
    await game.displayMode(this.host.menu.full)
    await game.load()
    return this.state()
  }

  state() {
    // Read fixed primitive observations only from the locked game entry.
    // Never evaluate a cartridge string, report, device ID or user input.
    const { contents, access } = this.game
    if (this.closed || contents.isDestroyed() || contents.getURL() !== access.entry) throw new Error('Trial closed')
    return deadline(contents.executeJavaScript(`({
      sandbox: typeof require === 'undefined' && typeof process === 'undefined' &&
        window.TeleOS?.id === location.host && window.TeleOS?.saves?.version === 1 &&
        !window.RTCPeerConnection && !window.webkitRTCPeerConnection && !window.WebTransport,
      canvas: state.canvas === true, stars: state.stars, saved: state.saved === true,
      paused: state.paused === true, resumed: state.resumed === true, failed: state.failed === true
    })`), 2000, 'Trial did not respond')
  }

  select() {
    const { contents, access } = this.game
    if (!this.visible || this.closed || !access.document(contents.getURL())) return
    return deadline(contents.executeJavaScript("document.getElementById('star').click()"), 2000, 'Trial did not respond')
  }

  async pause() {
    await this.game.suspend()
    return this.state()
  }

  async resume() {
    await this.game.resume()
    return this.state()
  }

  async close() {
    if (this.closed) return
    this.show(false)
    this.closed = true
    detachView(this.host.window, this.view)
    try { await this.game.close() } finally { this.discard() }
  }
}

module.exports = { disposable, StarTrail }
