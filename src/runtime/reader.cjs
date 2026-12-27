'use strict'
const { keyCharacter } = require('../input/keyboard.cjs')
const { owned, deadline, trackEditing } = require('./session.cjs')
const { FileChoosers } = require('./choosers.cjs')

function destination(access, url) {
  if (typeof url !== 'string' || url.length > 4096 || !access.document(url)) return null
  if (access.lookup(url) !== access.lookup(access.entry)) return { url }
  const hash = new URL(url).hash
  return { play: true, fragment: hash ? hash.slice(1) : undefined }
}

function logZoom(width) {
  return Math.min(3, Math.max(1, width / 1440))
}

// This fixed script is evaluated in the isolated world. The log cannot
// replace the methods the host uses to inspect the active selection.
function interact(action) {
  const dialog = document.querySelector('dialog[open]')
  if (action === 'back') {
    if (!dialog) return false
    dialog.close()
    return true
  }
  if (action === 'up' || action === 'down') {
    const top = innerHeight * (action === 'up' ? -0.55 : 0.55)
    const target = dialog || window
    target.scrollBy({ top, behavior: 'smooth' })
    return
  }
  if (action === 'left' || action === 'right') {
    const root = dialog || document
    const nodes = root.querySelectorAll('a[href],button:enabled,video[controls],audio[controls],input:enabled,summary')
    const items = Array.from(nodes).filter(node => node.getClientRects().length && !node.closest('[hidden],[inert]'))
    if (items.length === 0) return
    const i = items.indexOf(document.activeElement)
    const delta = action === 'left' ? -1 : 1
    const next = items[((i < 0 && delta < 0 ? 0 : i) + delta + items.length) % items.length]
    next.focus({ preventScroll: true })
    next.scrollIntoView({ block: 'nearest' })
  }
}

class LogReader {
  #pending

  constructor(contents, access, callbacks) {
    if (!access.log) throw new Error('No developer log for this cartridge')
    this.contents = contents
    this.access = access
    this.callbacks = callbacks
    this.closed = false
    this.choosers = new FileChoosers(this)
    trackEditing(this)
    contents.ipc.on('reader:link', (event, ...args) => {
      if (args.length !== 1 || this.closed || this.failure || !owned(contents, access, event)) return
      this.follow(args[0]).catch(() => this.failed())
    })
    contents.on('render-process-gone', () => this.#fail('renderer'))
    contents.on('preload-error', () => this.#fail('preload'))
  }

  failed(error) {
    this.#fail(error?.message === 'File input guard disconnected' ? 'detached' : 'interaction')
  }

  // Preserve only a host-defined stage. Never forward a document URL,
  // renderer error, preload path or local filename to diagnostics.
  #fail(stage) {
    if (this.closed || this.failure) return
    this.failure = new Error('The developer log could not load')
    this.failure.stage = stage
    this.#cancelLoad()
    this.callbacks.failure(this.failure)
  }

  #cancelLoad() {
    this.#pending?.resolve()
    this.#pending = null
  }

  async load(url = this.access.log) {
    if (this.closed || this.failure) return
    if (!destination(this.access, url)?.url) throw new Error('Invalid reader document')
    // A second link may arrive while the first page still awaits the guard.
    this.#cancelLoad()
    const pending = Promise.withResolvers()
    this.#pending = pending
    let stage = 'guard'
    try {
      await deadline(this.choosers.ensure(), 5000, 'Reader guard timed out', pending.promise)
      if (this.#pending !== pending) return
      stage = 'navigation'
      await deadline(this.contents.loadURL(url), 30000, 'Log loading timed out', pending.promise)
    } catch (error) {
      if (this.#pending !== pending || (stage === 'navigation' && error?.code === 'ERR_ABORTED')) return
      const timedOut = error?.message === (stage === 'guard' ? 'Reader guard timed out' : 'Log loading timed out')
      this.#fail(timedOut ? stage + '-timeout' : stage)
    } finally {
      if (this.#pending === pending) this.#pending = null
    }
  }

  resize(width) {
    if (this.closed || this.failure) return
    const zoom = logZoom(width)
    if (Math.abs(this.contents.getZoomFactor() - zoom) > .001) this.contents.setZoomFactor(zoom)
  }

  async follow(url) {
    if (this.closed || this.failure) return
    const next = destination(this.access, url)
    if (next?.play) return this.callbacks.play(next.fragment)
    if (next?.url) await this.load(next.url)
  }

  async handle(action) {
    if (this.closed || this.failure) return
    if (action === 'home') return this.callbacks.dismiss()
    if (action === 'details') return this.load()
    if (action === 'select') {
      const { contents } = this
      if (this.#pending || contents.isDestroyed() || contents.isLoadingMainFrame()) return
      const frame = contents.mainFrame
      if (frame && !frame.detached && frame.url === contents.getURL() && destination(this.access, frame.url)?.url) {
        frame.send('reader:select')
      }
      return
    }
    if (!['back', 'up', 'down', 'left', 'right'].includes(action)) return
    const code = '(' + interact.toString() + ')(' + JSON.stringify(action) + ')'
    const result = await this.contents.executeJavaScriptInIsolatedWorld(1001, [{ code }])
    if (this.closed || this.failure) return
    if (action === 'back' && !result) {
      const history = this.contents.navigationHistory
      if (history.canGoBack()) history.goBack()
      else return this.callbacks.dismiss()
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.#cancelLoad()
    if (!this.contents.isDestroyed()) {
      this.contents.setAudioMuted(true)
      this.contents.stop()
      this.contents.close({ waitForBeforeUnload: false })
    }
  }
}

function logKey(input, mac = process.platform === 'darwin') {
  if (input.alt || input.shift || input.isComposing) return
  const key = keyCharacter(input)
  if (input.meta || input.control) {
    if (input.meta === mac && input.control !== mac && key === 'l') return 'toggle'
    return
  }
  const keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    Enter: 'select', NumpadEnter: 'select', Escape: 'back', Backspace: 'back' }
  if (key === 'x') return 'details'
  if (Object.hasOwn(keys, input.code)) return keys[input.code]
}

module.exports = { LogReader, destination, logZoom, logKey }
