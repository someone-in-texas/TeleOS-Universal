'use strict'
const { dimensions } = require('./format.cjs')
const { inspect } = require('./png.cjs')
const { decode } = require('./pixels.cjs')

// Chromium rounds the toolbar and reader up to whole pixels separately.
// If that adds a row, take it from the toolbar's bottom padding so the
// page stays intact and the combined image matches a single Home frame.
async function fitHeader(image, bar, rect, header) {
  if (!rect || !header.rect || rect.width !== header.rect.width) return bar
  const { width, height } = bar.getSize()
  const page = image.getSize()
  if (width !== page.width || height < 2 || width % rect.width === 0) return bar
  try {
    const scale = await header.readScale()
    if (!Number.isFinite(scale) || scale <= 0) return bar
    const pixels = size => Math.ceil(size * scale)
    if (pixels(rect.width) !== width || pixels(rect.height) !== page.height ||
        pixels(header.rect.height) !== height ||
        pixels(rect.height + header.rect.height) !== page.height + height - 1) return bar
    const trimmed = bar.crop({ x: 0, y: 0, width, height: height - 1 })
    const size = trimmed.getSize()
    if (!trimmed.isEmpty() && size.width === width && size.height === height - 1) return trimmed
  } catch { /* Keep both frames if scale or cropping is unavailable. */ }
  return bar
}

// Build the receipt from the same owned frames after the write succeeds.
// Decode only the small, resized PNG. The receipt gets no file or game URL.
function thumbnail(image, header) {
  try {
    const { width, height } = image.getSize()
    const bar = header?.getSize()
    if (bar && bar.width !== width) return
    const total = height + (bar?.height || 0)
    dimensions(width, total)
    const scale = Math.min(1, 174 / width, 104 / total)
    const w = Math.max(1, Math.round(width * scale))
    const h = Math.max(bar ? 2 : 1, Math.round(total * scale))
    const top = bar ? Math.max(1, Math.min(h - 1, Math.round(bar.height * scale))) : 0
    const rgba = new Uint8Array(w * h * 4)
    const copy = (source, rows, offset) => {
      const small = source.resize({ width: w, height: rows, quality: 'good' })
      const frame = inspect(small.toPNG(), false)
      if (frame.width !== w || frame.height !== rows) throw new Error('Unexpected thumbnail dimensions')
      rgba.set(decode(frame).rgba, 4 * w * offset)
    }
    if (header) copy(header, top, 0)
    copy(image, h - top, top)
    return { width: w, height: h, rgba }
  } catch {
    // An unavailable thumbnail must not turn a successful save into an error.
    return undefined
  }
}

const labels = new Map(Object.entries({
  library: 'All Games', libraryGame: 'Game Actions', add: 'Add Game', manual: 'Add Game',
  gameStats: 'Game Stats', details: 'Game Details', controllers: 'Controllers', types: 'Controller Types',
  player: 'Player', test: 'Test Controls', order: 'Change Order',
  profile: 'Controller Profile', settings: 'Settings', keys: 'Keyboard & Mouse', updates: 'Updates',
  help: 'Controls & Display', about: 'About TeleOS Universal', consoleLog: 'TeleOS Developer Log',
  stats: 'Play Stats', gallery: 'Gallery',
  power: 'Power Off', confirmClose: 'Close Game', confirmSwitch: 'Close Game', quit: 'Quit', problem: 'Message', welcome: 'Welcome'
}))

function origin(menu, version, log, game) {
  if (menu.phase === 'playing' && game) {
    return { source: 'Game', title: game.title, screen: 'Game', gameID: game.id,
      ...(game.version ? { version: game.version } : {}) }
  }
  if (menu.phase !== 'home') return
  const screen = log ? 'Developer Log' : menu.layer?.key === 'help' && menu.mac ? 'Controls & AirPlay' :
    menu.layer ? labels.get(menu.layer.key) : 'Home'
  if (screen) return { source: 'TeleOS', title: 'TeleOS', version, screen }
}

class Capture {
  constructor(photos, version, target, notify, clock = () => performance.now()) {
    this.photos = photos
    this.version = version
    this.target = target
    this.notify = notify
    this.clock = clock
    this.after = 0
    this.blocked = false
    this.pending = new Set()
  }

  protect(now) {
    if (this.blocked && !now) this.after = this.clock() + 300
    this.blocked = now
  }

  permitted() {
    if (this.closed || this.blocked || this.clock() < this.after) return
    return this.target()
  }

  async take() {
    if (this.draining) return
    const source = this.permitted()
    if (!source) return
    if (this.pending.size >= 3) {
      this.notify('Still saving photos', false)
      return
    }
    const at = Date.now()
    const frame = this.snapshot(source, at)
    this.pending.add(frame)
    try {
      const { record, image, bar } = await frame || {}
      if (record) {
        const last = this.pending.size === 1
        const preview = last && thumbnail(image, bar)
        this.notify(last ? 'Screenshot saved' : '', true, record, ...(preview ? [preview] : []))
      }
      return record
    } catch {
      this.notify('Couldn’t save screenshot', false)
    } finally { this.pending.delete(frame) }
  }

  async snapshot({ contents, origin, rect, header, serial, painted, restoreNotices }, at) {
    const offset = -new Date(at).getTimezoneOffset() * 60
    const unchanged = () => {
      const current = this.permitted()
      return current?.contents === contents && current.serial === serial &&
        current.header?.generation === header?.generation && current.header?.contents === header?.contents
    }
    let image, bar
    try {
      if (painted) {
        const ready = await painted()
        if (!unchanged()) return
        if (!ready) throw new Error('Home capture unavailable')
      }
      const page = contents.capturePage(rect)
      if (header) [image, bar] = await Promise.all([page, header.contents.capturePage(header.rect)])
      else image = await page
    } finally {
      restoreNotices?.()
    }
    if (!unchanged()) return
    if (image.isEmpty() || bar?.isEmpty()) throw new Error('Empty capture')
    if (bar) {
      bar = await fitHeader(image, bar, rect, header)
      if (!unchanged()) return
    }
    const { width, height } = image.getSize()
    dimensions(width, height + (bar?.getSize().height || 0))
    const record = await this.photos.request('capture', { bytes: image.toPNG(), header: bar?.toPNG(),
      at, offset, origin, version: this.version })
    return { record, image, bar }
  }

  async drain() {
    this.draining = true
    await Promise.allSettled(this.pending)
    this.closed = true
  }
}

module.exports = { Capture, origin }
