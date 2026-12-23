'use strict'
const path = require('node:path')
const { WebContentsView } = require('electron')
const { preferences, limitNavigation } = require('../host/isolation.cjs')
const { barURL, toolbarCommand } = require('./window.cjs')

// This view shares Home's fixed resource map. It is never part of a game
// or reader document. Keep keyboard focus in the underlying guest.
class Toolbar {
  constructor(desktop) {
    this.host = desktop
    this.generation = 0
    const prefs = preferences(desktop.contents.session, path.join(__dirname, 'toolbar-preload.cjs'))
    this.view = new WebContentsView({ webPreferences: { ...prefs, offscreen: desktop.smoke,
      backgroundThrottling: !desktop.smoke, transparent: true } })
    this.view.setBackgroundColor('#00000000')
    this.view.setVisible(false)
    desktop.window.contentView.addChildView(this.view)
    const contents = this.contents = this.view.webContents
    if (desktop.smoke && contents.isOffscreen()) contents.startPainting()
    limitNavigation(contents)
    for (const name of ['preload-error', 'render-process-gone']) contents.on(name, () => {
      if (!desktop.ending) desktop.fail(new Error('Console controls unavailable'))
    })
    contents.ipc.on('toolbar:action', (event, ...args) => {
      if (!this.visible) return
      const id = this.generation
      const action = toolbarCommand(contents, event, args, id, this.mode)
      if (action) desktop.run(() => id === this.generation && this.activate(action))
    })
    contents.on('before-mouse-event', (_, mouse) => {
      if (mouse.type === 'mouseMove' && this.mode === 'game') this.reveal(2000)
    })
    desktop.bindKeys(contents, 'toolbar', () => this.visible)
  }

  async open() {
    await this.contents.loadURL(barURL)
    this.ready = true
  }

  watchGame(live) {
    live.game.contents.on('before-mouse-event', (_, mouse) => {
      if (this.guest !== live.game || mouse.type !== 'mouseMove' || mouse.y < 0 ||
          this.host.bounds().game.y + mouse.y >= 80) return
      this.reveal(2000)
    })
  }

  watchReader(reader) {
    for (const name of ['did-start-loading', 'did-stop-loading', 'did-navigate-in-page']) {
      reader.contents.on(name, () => {
        if (this.guest === reader && !reader.closed) this.sync()
      })
    }
  }

  get hint() {
    const { menu } = this.host
    return menu.shortcuts.values.home ? menu.shortcuts.hint('home') : menu.mac ? '⌘↩' : 'Ctrl+Enter'
  }

  sync() {
    const { menu, window, active, transitioning, ending, live, log } = this.host
    if (!this.ready || ending) return
    const reader = log?.reader
    const playing = menu.phase === 'playing' && active && !transitioning && !live?.game.closing
    const next = reader && !reader.closed ? reader : playing && live ? live.game : null
    const changed = next !== this.guest
    if (changed) {
      this.hide()
      this.guest = next
      this.mode = next === reader && reader ? 'reader' : next ? 'game' : null
    }
    if (!next) return
    const state = reader ? {
      mode: 'reader', title: menu.home.game.title, resume: menu.suspended,
      loading: reader.contents.isLoadingMainFrame(), history: reader.contents.navigationHistory.canGoBack()
    } : { mode: 'game', hint: this.hint }
    const content = JSON.stringify(state)
    if (changed || content !== this.content) {
      this.content = content
      this.contents.send('toolbar:view', ++this.generation, state)
    }
    if (changed) window.contentView.addChildView(this.view)
    this.resize()
    if (reader) {
      this.visible = true
      this.view.setVisible(true)
    } else if (changed && !menu.pad) this.reveal(2300)
  }

  resize() {
    if (!this.mode) return
    const { edge, reader } = this.host.bounds()
    const bounds = this.mode === 'reader' ? reader : edge
    const current = this.view.getBounds()
    if (Object.keys(bounds).every(key => bounds[key] === current[key])) return
    this.view.setBounds(bounds)
    // Electron sizes offscreen backing surfaces to the parent window.
    // Keep the test renderer at the interactive view's actual CSS size.
    if (this.host.smoke && this.contents.isOffscreen()) {
      const { width, height } = bounds
      this.contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width, height },
        viewPosition: { x: 0, y: 0 }, viewSize: { width, height }, deviceScaleFactor: 0, scale: 1 })
    }
  }

  reveal(ms) {
    if (this.mode !== 'game' || this.host.ending || !this.host.active || this.host.transitioning) return
    clearTimeout(this.timer)
    this.visible = true
    this.view.setVisible(true)
    this.timer = setTimeout(() => this.hide(), ms)
  }

  hide() {
    clearTimeout(this.timer)
    this.visible = false
    this.view.setVisible(false)
  }

  async activate(action) {
    const { active, transitioning, ending, live, log, menu } = this.host
    if (!this.visible || !active || transitioning || ending) return
    if (this.mode === 'game' && this.guest === live?.game && menu.phase === 'playing') {
      if (action === 'home') return this.host.dispatch('home')
      return
    }
    const reader = log?.reader
    if (!reader || reader.closed || this.guest !== reader) return
    if (action === 'home') return reader.handle('home')
    if (action === 'play') return log.finish(true)
    const history = reader.contents.navigationHistory
    if (action === 'back' && history.canGoBack()) history.goBack()
    if (action === 'reload') await reader.handle('details')
    if (!reader.closed && this.guest === reader) reader.contents.focus()
  }

  close() {
    this.hide()
    this.guest = null
    this.ready = false
    this.generation++
    this.host.window.contentView.removeChildView(this.view)
    if (!this.contents.isDestroyed()) this.contents.close({ waitForBeforeUnload: false })
  }
}

module.exports = { Toolbar }
