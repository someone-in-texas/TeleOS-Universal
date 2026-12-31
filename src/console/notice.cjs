'use strict'
const { preferences, limitNavigation } = require('../host/isolation.cjs')
const { wayland } = require('../host/linux-desktop.cjs')
const { deadline } = require('../runtime/session.cjs')
const { noticeFrame, homeVisible, showView, detachView } = require('./window.cjs')
const { origin, entry } = require('./protocol.cjs')
const page = origin + 'notice.html'

function playerHint(seat) {
  return { seat, text: 'Player ' + (seat + 1) + '  ·  Switch to Player 1',
    detail: 'Home › Controllers › Change Order', success: true }
}

function saveHint(count) {
  return { kind: 'save', success: true, text: count === 1 ? '1 save imported' : count + ' saves imported',
    detail: count === 1 ? 'Original kept' : 'Originals kept' }
}

function batteryHint(warning, mac) {
  if (warning.kind === 'host') {
    return { text: (mac ? 'Mac battery low' : 'Battery low') + ' · ' + warning.percent + '%',
      detail: mac ? 'Connect your Mac to power.' : 'Connect your computer to power.' }
  }
  return { seat: warning.index, text: 'Player ' + (warning.index + 1) + '  ·  Battery critical',
    detail: 'Plug in this controller to charge it.' }
}

// Keep receipts outside both the cartridge DOM and the content captured
// by WebContents.capturePage(). Wayland can activate even a non-focusable
// popup, which suspends the game. Give that desktop a sibling view.
class Notice {
  constructor(host, kind = 'capture') {
    this.host = host
    this.parent = host.window
    // A separate hidden X11 popup also remains in the AT-SPI tree.
    this.inline = wayland() || host.screenReader
    this.kind = kind
    this.visible = false
    this.generation = 0
    this.container = this.parent.contentView
    this.reposition = () => this.place()
    this.parent.on('move', this.reposition)
    this.parent.on('resize', this.reposition)
    this.container.on('bounds-changed', this.reposition)
  }

  get usesHomeDocument() {
    return !!this.host.screenReader && homeVisible(this.host)
  }

  get contents() {
    if (this.surface && (this.inline || !this.surface.isDestroyed())) return this.surface.webContents
  }

  bounds() {
    const frame = this.parent.getContentBounds()
    if (this.inline) frame.x = frame.y = 0
    if (this.kind !== 'capture' && !this.belowHeader && this.host.menu.mac && !this.host.menu.full) {
      const inset = this.host.bounds().game.y
      frame.y += inset
      frame.height -= inset
    }
    return noticeFrame(frame, this.kind, this.belowHeader, this.opposite)
  }

  place() {
    if (!this.visible || this.inHome || !this.contents || this.contents.isDestroyed() || this.parent.isDestroyed()) return
    const bounds = this.bounds()
    if (this.inline) require('../runtime/view.cjs').fitView(this.surface, bounds)
    else this.surface.setBounds(bounds)
  }

  // Move away from the pointer. Duplicate moves can arrive before the
  // compositor has applied the new position. Never replay a click.
  avoid(mouse) {
    if (mouse.type === 'mouseLeave') this.crossing = false
    if (!this.visible || this.crossing || mouse.type !== 'mouseMove') return
    this.crossing = true
    this.opposite = !this.opposite
    this.place()
    clearTimeout(this.reset)
    this.reset = setTimeout(() => { this.crossing = false }, 100)
  }

  returnFocus() {
    const { host, parent, contents } = this
    if (host.ending || !host.active || host.transitioning || host.sheetOpen || parent.isDestroyed() ||
        !parent.isFocused() || !contents || contents.isDestroyed() || !contents.isFocused()) return
    const target = host.log ? host.log.reader?.contents :
      host.menu.phase === 'playing' ? host.live?.game.contents : host.contents
    if (target && !target.isDestroyed()) target.focus()
  }

  create() {
    const { BrowserWindow, WebContentsView } = require('electron')
    const webPreferences = { ...preferences(this.host.contents.session),
      autoplayPolicy: 'no-user-gesture-required' }
    // The hidden macOS check has no visible popup compositor surface.
    // Give diagnostic capture its own offscreen pixels on that host.
    if (this.host.smoke && process.platform === 'darwin') {
      webPreferences.offscreen = true
      webPreferences.backgroundThrottling = false
    }
    if (this.inline) {
      // Loading an attached document can give it focus, even when hidden.
      // Attach only after the first load has completed.
      const view = this.surface = new WebContentsView({ webPreferences: {
        ...webPreferences, offscreen: this.host.smoke, backgroundThrottling: !this.host.smoke
      } })
      view.setVisible(false)
      view.setBounds({ x: 0, y: 0, width: 340, height: 58 })
      view.setBackgroundColor('#00000000')
      this.contents.on('before-mouse-event', (_, mouse) => this.avoid(mouse))
      this.contents.on('focus', () => setImmediate(() => this.returnFocus()))
    } else {
      const popup = this.surface = new BrowserWindow({ parent: this.parent, width: 340, height: 58, focusable: false,
        skipTaskbar: true, transparent: true, frame: false, hasShadow: false, resizable: false, show: false,
        webPreferences })
      this.firstPaint = process.platform === 'linux'
      popup.setIgnoreMouseEvents(true)
      popup.setMenu(null)
    }
    limitNavigation(this.contents)
    this.ready = this.contents.loadURL(page)
  }

  async show({ text, detail, seat, success = false, sound = false, preview, announce = true, kind = this.kind }) {
    if (this.closed || this.parent.isDestroyed()) return
    // An extra visible document switches Orca out of focus mode even if
    // it never gets the keyboard. Keep the receipt in the active Home page.
    const { host } = this
    const inHome = this.usesHomeDocument
    if (this.visible && this.inHome !== inHome) this.hide()
    const id = ++this.generation
    const info = { text, detail, seat, success, sound, kind,
      preview: kind === 'capture' && success && text ? preview : undefined }
    if ((kind === 'power' || kind === 'save') && host.screenReader) info.announce = announce
    // Saves share the capture surface. A newer receipt replaces the old one.
    if (text) this.currentKind = kind
    this.inHome = inHome
    if (inHome) {
      if (host.contents.isDestroyed() || host.contents.getURL() !== entry) return
      host.contents.send('notice:home', kind, info)
    } else if (!await this.showSurface(id, info)) return
    if (id !== this.generation || !text) return
    this.visible = true
    clearTimeout(this.timer)
    if (kind !== 'power') {
      this.timer = setTimeout(() => this.hide(), kind === 'player' || kind === 'save' ? 4000 : success ? 1600 : 3000)
    }
    return true
  }

  async showSurface(id, info) {
    if (!this.contents || this.contents.isDestroyed()) this.create()
    await this.ready
    if (this.generation !== id || this.parent.isDestroyed()) return
    const { contents, surface } = this
    if (!contents || contents.isDestroyed() || contents.getURL() !== page) return
    contents.send('notice:view', info)
    if (!info.text) return
    this.opposite = this.crossing = false
    if (this.firstPaint) {
      // A newly mapped X11 popup can show an empty rectangle for the
      // entire first render. Give this private document time to paint at
      // its final size. A stalled compositor must not suppress a warning.
      surface.setBounds(this.bounds())
      const code = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))'
      const paint = contents.executeJavaScriptInIsolatedWorld(1003, [{ code }])
      await deadline(paint, 500, 'Notice paint delayed').catch(() => {})
      if (id !== this.generation || this.parent.isDestroyed() || surface.isDestroyed() ||
          contents.isDestroyed() || contents.getURL() !== page) return
      this.firstPaint = false
    }
    this.visible = true
    if (this.inline) this.parent.contentView.addChildView(surface)
    this.place()
    if (this.inline) surface.setVisible(true)
    else if (!this.host.smoke) surface.showInactive()
    return true
  }

  hide() {
    this.generation++
    this.visible = false
    this.currentKind = null
    clearTimeout(this.timer)
    clearTimeout(this.reset)
    if (this.inHome) {
      this.inHome = false
      const { contents } = this.host
      if (!contents.isDestroyed() && contents.getURL() === entry) contents.send('notice:home', this.kind, null)
      return
    }
    const { contents, surface } = this
    if (contents && !contents.isDestroyed()) {
      if (this.inline) showView(this.host, surface, false)
      else surface.hide()
      if (contents.getURL() === page) contents.send('notice:view', null)
    }
  }

  close() {
    this.closed = true
    this.parent.off('move', this.reposition)
    this.parent.off('resize', this.reposition)
    this.container.off('bounds-changed', this.reposition)
    this.hide()
    if (!this.surface) return
    if (this.inline) {
      detachView(this.parent, this.surface)
      if (!this.contents.isDestroyed()) this.contents.close({ waitForBeforeUnload: false })
    } else if (!this.surface.isDestroyed()) this.surface.destroy()
    this.surface = null
  }
}

module.exports = { Notice, playerHint, batteryHint, saveHint }
