'use strict'
const { BrowserWindow } = require('electron')
const path = require('node:path')
const { preferences, limitNavigation } = require('../host/isolation.cjs')
const { origin } = require('./protocol.cjs')
const page = origin + 'notice.html'

// An independent click-through receipt stays out of both the cartridge DOM
// and the content captured by WebContents.capturePage().
class Notice {
  constructor(parent, session, smoke, kind = 'capture') {
    this.parent = parent
    this.session = session
    this.smoke = smoke
    this.kind = kind
    this.generation = 0
    parent.on('move', () => this.place())
    parent.on('resize', () => this.place())
  }

  place() {
    if (!this.visible || !this.window || this.window.isDestroyed() || this.parent.isDestroyed()) return
    const { x, y, width, height } = this.parent.getContentBounds()
    if (this.kind === 'capture') {
      const scale = Math.min(width / 1440, height / 810)
      this.window.setBounds({ x: x + Math.round(28 * scale), y: y + Math.round(26 * scale),
        width: Math.max(1, Math.round(350 * scale)), height: Math.max(1, Math.round(78 * scale)) })
      return
    }
    const size = this.kind === 'player' ? 425 : 340
    if (this.kind === 'power') {
      this.window.setBounds({ x: x + width - size - 24, y: y + (this.belowHeader ? Math.round(height * .15) : 24),
        width: size, height: 58 })
      return
    }
    this.window.setBounds({ x: x + Math.round((width - size) / 2),
      y: y + (this.kind === 'player' ? height - 98 : 32), width: size, height: 58 })
  }

  async show(text, success, sound, preview) {
    const id = ++this.generation
    if (!this.window || this.window.isDestroyed()) {
      const popup = new BrowserWindow({ parent: this.parent, width: 340, height: 58, focusable: false,
        skipTaskbar: true, transparent: true, frame: false, hasShadow: false, resizable: false, show: false,
        webPreferences: { ...preferences(this.session, path.join(__dirname, 'notice-preload.cjs')),
          autoplayPolicy: 'no-user-gesture-required' } })
      popup.setIgnoreMouseEvents(true)
      popup.setMenu(null)
      limitNavigation(popup.webContents)
      this.window = popup
      this.ready = popup.loadURL(page)
    }
    await this.ready
    if (this.generation !== id) return
    const contents = this.window.webContents
    if (contents.isDestroyed() || contents.getURL() !== page) return
    contents.send('notice:view', { text, success, sound, kind: this.kind,
      preview: this.kind === 'capture' && success && text ? preview : undefined })
    if (!text) return
    this.visible = true
    this.place()
    if (!this.smoke) this.window.showInactive()
    clearTimeout(this.timer)
    if (this.kind !== 'power') {
      this.timer = setTimeout(() => this.hide(), this.kind === 'player' ? 4000 : success ? 1600 : 3000)
    }
  }

  hide() {
    this.generation++
    this.visible = false
    clearTimeout(this.timer)
    if (this.window && !this.window.isDestroyed()) {
      this.window.hide()
      const contents = this.window.webContents
      if (!contents.isDestroyed() && contents.getURL() === page) contents.send('notice:view', null)
    }
  }

  close() {
    this.hide()
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
  }
}

module.exports = { Notice }
