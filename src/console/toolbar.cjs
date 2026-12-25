'use strict'
const path = require('node:path')
const { WebContentsView } = require('electron')
const { preferences, limitNavigation } = require('../host/isolation.cjs')
const { barURL, toolbarCommand, showView, detachView } = require('./window.cjs')
const { fitView } = require('../runtime/view.cjs')

// This view shares Home's fixed resource map. It is never part of a game
// or reader document. F6 moves between the log and its controls.
class Toolbar {
  constructor(desktop) {
    this.host = desktop
    this.generation = 0
    const prefs = preferences(desktop.contents.session, path.join(__dirname, 'toolbar-preload.cjs'))
    this.view = new WebContentsView({ webPreferences: { ...prefs, offscreen: desktop.smoke,
      backgroundThrottling: !desktop.smoke, transparent: true, autoplayPolicy: 'no-user-gesture-required' } })
    this.view.setBackgroundColor('#00000000')
    this.view.setVisible(false)
    if (!desktop.screenReader) desktop.window.contentView.addChildView(this.view)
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

  // Keep transition sounds in host controls. A fast game load can mute
  // Home before its first audio sample, and Resume starts in play.
  sound(foreground, cue) {
    const { menu } = this.host
    this.contents.setAudioMuted(!foreground)
    if (!foreground || !menu.settings.chimes || !this.ready) return
    const name = cue === 'launch' ? 'launch' : cue === 'resume' ? 'select' : null
    if (name && menu.home.media.has('Audio/' + name + '.m4a')) this.contents.send('toolbar:cue', name)
  }

  watchGame(live) {
    live.game.contents.on('before-mouse-event', (_, mouse) => {
      if (this.guest !== live.game || mouse.type !== 'mouseMove' || mouse.y < 0 ||
          this.host.bounds().game.y + mouse.y >= 80) return
      this.reveal(2000)
    })
  }

  watchReader(reader) {
    reader.contents.on('focus', () => {
      if (this.guest === reader && !reader.closed) this.contents.send('toolbar:focus', this.generation, false)
    })
    for (const name of ['did-start-loading', 'did-stop-loading', 'did-navigate-in-page']) {
      reader.contents.on(name, () => {
        if (this.guest === reader && !reader.closed) {
          this.sync()
          this.host.menus.sync()
        }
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
    const playing = menu.phase === 'playing' && active && !this.host.sheetOpen && !transitioning && !live?.game.closing
    const next = reader && !reader.closed ? reader : playing && live ? live.game : null
    const changed = next !== this.guest
    if (changed) {
      this.hide()
      this.guest = next
      this.mode = next === reader && reader ? 'reader' : next ? 'game' : null
    }
    if (!next) return
    const state = reader ? {
      mode: 'reader', title: log.cartridge.metadata.title, resume: menu.suspendedID === log.cartridge.metadata.id,
      loading: reader.contents.isLoadingMainFrame(), history: reader.contents.navigationHistory.canGoBack()
    } : { mode: 'game', hint: this.hint }
    const content = JSON.stringify(state)
    if (changed || content !== this.content) {
      this.content = content
      this.contents.send('toolbar:view', ++this.generation, state)
    }
    if (changed && !this.host.screenReader) window.contentView.addChildView(this.view)
    this.resize()
    if (reader) {
      this.visible = true
      showView(this.host, this.view, true)
    } else if (changed && !menu.pad) this.reveal(2300)
  }

  resize() {
    if (!this.mode) return
    const { edge, reader } = this.host.bounds()
    fitView(this.view, this.mode === 'reader' ? reader : edge)
  }

  reveal(ms) {
    if (this.mode !== 'game' || this.host.ending || !this.host.active || this.host.transitioning) return
    clearTimeout(this.timer)
    this.visible = true
    showView(this.host, this.view, true)
    this.timer = setTimeout(() => this.hide(), ms)
  }

  hide() {
    clearTimeout(this.timer)
    this.visible = false
    showView(this.host, this.view, false)
  }

  // Transfer focus explicitly when leaving the buttons. An offscreen
  // reader may receive keys without an OS focus event.
  focusReader(reader) {
    this.contents.send('toolbar:focus', this.generation, false)
    reader.contents.focus()
  }

  switchFocus(source) {
    const reader = this.host.log?.reader
    if (!this.visible || this.mode !== 'reader' || !reader || reader.closed || this.guest !== reader) return
    if (source === this.contents) return this.focusReader(reader)
    if (source !== reader.contents) return
    this.contents.focus()
    this.contents.send('toolbar:focus', this.generation, true)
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
    if (!reader.closed && this.guest === reader) this.focusReader(reader)
  }

  close() {
    this.hide()
    this.guest = null
    this.ready = false
    this.generation++
    detachView(this.host.window, this.view)
    if (!this.contents.isDestroyed()) this.contents.close({ waitForBeforeUnload: false })
  }
}

module.exports = { Toolbar }
