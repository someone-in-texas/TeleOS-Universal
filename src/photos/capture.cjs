'use strict'
const { dimensions } = require('./format.cjs')

const labels = new Map(Object.entries({
  library: 'All Games', libraryGame: 'Game Actions', add: 'Add Game', manual: 'Add Game',
  gameStats: 'Game Stats', details: 'Game Details', controllers: 'Controllers', types: 'Controller Types',
  profile: 'Controller Profile', settings: 'Settings', keys: 'Keyboard & Mouse', updates: 'Updates',
  help: 'Controls & Display', about: 'TeleOS Developer Log', stats: 'Play Stats', gallery: 'Gallery',
  power: 'Power Off', confirmClose: 'Close Game', quit: 'Quit', problem: 'Message', welcome: 'Welcome'
}))

function origin(menu, version, log, game) {
  if (menu.phase === 'playing' && game) {
    return { source: 'Game', title: game.title, screen: 'Game', gameID: game.id,
      ...(game.version ? { version: game.version } : {}) }
  }
  if (menu.phase !== 'home') return
  const screen = log ? 'Developer Log' : menu.layer ? labels.get(menu.layer.key) : 'Home'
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
    this.shop = false
    this.pending = new Set()
  }

  browsing(now) {
    if (this.shop && !now) this.after = this.clock() + 300
    this.shop = now
  }

  permitted() {
    if (this.closed || this.shop || this.clock() < this.after) return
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
      const record = await frame
      if (record) this.notify(this.pending.size === 1 ? 'Screenshot saved' : '', true, record)
      return record
    } catch {
      this.notify('Couldn’t save screenshot', false)
    } finally { this.pending.delete(frame) }
  }

  async snapshot({ contents, origin, serial }, at) {
    const offset = -new Date(at).getTimezoneOffset() * 60
    const image = await contents.capturePage()
    const current = this.permitted()
    if (current?.contents !== contents || current.serial !== serial) return
    if (image.isEmpty()) throw new Error('Empty capture')
    const { width, height } = image.getSize()
    dimensions(width, height)
    return this.photos.request('capture', { bytes: image.toPNG(), at, offset, origin, version: this.version })
  }

  async drain() {
    this.draining = true
    await Promise.allSettled(this.pending)
    this.closed = true
  }
}

module.exports = { Capture, origin }
