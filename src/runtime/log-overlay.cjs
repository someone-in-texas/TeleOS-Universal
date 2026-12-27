'use strict'
const { createView, fitView } = require('./view.cjs')
const { LogReader, logKey, logZoom } = require('./reader.cjs')

class LogOverlay {
  constructor(window, cartridge, handlers) {
    this.window = window
    this.cartridge = cartridge
    this.handlers = handlers
    this.reader = null
  }

  async open() {
    if (this.reader || !this.cartridge.access.log) return
    const access = this.cartridge.reader || this.cartridge.access
    const zoom = logZoom(this.window.getContentSize()[0])
    const view = createView({ metadata: this.cartridge.metadata, access }, { reader: true, zoomFactor: zoom })
    const reader = new LogReader(view.webContents, access, {
      failure: error => this.handlers.failure(error),
      play: fragment => this.finish(true, fragment),
      dismiss: () => this.finish(false)
    })
    this.view = view
    this.reader = reader
    view.webContents.on('did-navigate', () => {
      if (this.reader === reader) this.resize()
    })
    this.window.contentView.addChildView(view)
    this.resize()
    if (this.handlers.bindKeys) this.handlers.bindKeys(reader)
    else view.webContents.on('before-input-event', (event, input) => {
      if (reader.editing || input.isComposing) return
      const action = logKey(input)
      if (!action) return
      event.preventDefault()
      if (input.type !== 'keyDown' || (input.isAutoRepeat && !['up', 'down'].includes(action))) return
      reader.handle(action === 'toggle' ? 'home' : action).catch(() => reader.failed())
    })
    await reader.load()
    if (this.reader === reader && !reader.failure) {
      this.resize()
      view.webContents.focus()
    }
  }

  resize() {
    if (!this.reader) return
    const [width, height] = this.window.getContentSize()
    const y = this.handlers.top?.() || 0
    const bounds = { x: 0, y, width, height: Math.max(1, height - y) }
    // Windows can give an offscreen reader the outer window's frame
    // dimensions even without a toolbar. Match the actual content area.
    fitView(this.view, bounds)
    this.reader.resize(width)
  }

  finish(play, fragment) {
    if (!this.reader) return
    this.close()
    return play ? this.handlers.play(fragment) : this.handlers.dismiss()
  }

  close() {
    if (!this.reader) return
    const reader = this.reader
    this.reader = null
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(this.view)
    this.view = null
    reader.close()
  }
}

module.exports = { LogOverlay }
