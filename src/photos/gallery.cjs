'use strict'
const { effects, orders, ordered, label } = require('./format.cjs')
const filters = effects.slice(1)
const pageSize = 6
const tileSize = 768, stripSize = 240, previewSize = 4096
const wrap = (value, count) => (value + count) % count
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
const precise = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })
const stamp = (p, format) => format.format(new Date(p.capturedAt + p.offset * 1000))

class Gallery {
  constructor(photos, repaint, feedback) {
    this.photos = photos
    this.repaint = repaint
    this.feedback = feedback
    this.order = 0
    this.effect = 0
    this.mode = 'grid'
    this.cursor = 0
    this.items = []
    this.active = false
    this.serial = 0
    this.revision = 0
    this.media = new Map()
    this.names = new Map()
    this.queue = []
    this.saving = false
  }

  get selected() { return this.items[this.cursor] }
  get page() { return Math.floor(this.cursor / pageSize) }
  get pages() { return Math.max(1, Math.ceil(this.items.length / pageSize)) }
  get visible() { return this.items.slice(this.page * pageSize, (this.page + 1) * pageSize) }
  get applied() { return this.mode === 'filters' && !this.comparing ? filters[this.effect] : 'Original' }
  get large() { return this.names.get(this.shown) }
  get canSave() {
    return this.mode === 'filters' && !this.comparing && !this.saving && !this.rendering && !this.indexing &&
      !!this.large && !!this.selected && this.shown === this.key(this.selected, this.applied, previewSize)
  }

  grid() {
    this.shown = undefined
    this.rendering = false
    this.clean = false
    this.comparing = false
    this.message = ''
    this.mode = 'grid'
  }

  close() {
    this.active = false
    this.indexing = false
    this.revision++
    this.grid()
    this.queue = []
    this.media.clear()
    this.names.clear()
  }

  async open() {
    this.active = true
    this.grid()
    return this.refresh()
  }

  async refresh() {
    if (!this.active) return
    const revision = ++this.revision
    this.indexing = true
    this.message = ''
    try {
      const result = await this.photos.request('index')
      if (revision !== this.revision) return
      this.media.clear()
      this.names.clear()
      this.skipped = result.skipped
      this.arrange(result.photos, this.selected?.id)
    } catch {
      if (revision !== this.revision) return
      this.message = 'Couldn’t read MyPhotos. Refresh to try again.'
      // Starting a scan invalidated the requests for the old index.
      // Keep its displayed frame and request any missing previews again.
      this.prepare(true)
    } finally {
      if (revision === this.revision) {
        this.indexing = false
        this.repaint()
      }
    }
  }

  arrange(items, id, keepPreview = false) {
    this.items = ordered(items, orders[this.order])
    this.cursor = this.items.findIndex(item => item.id === id)
    if (this.cursor < 0) {
      this.cursor = 0
      if (this.mode !== 'grid') this.grid()
    }
    this.prepare(keepPreview)
  }

  include(meta, select = false) {
    if (!this.active) return
    const keep = select ? meta.id : this.selected?.id || meta.id
    const items = this.items.filter(item => item.id !== meta.id)
    this.arrange([...items, meta], keep, true)
    if (this.indexing) this.refresh()
  }

  key(item, effect, limit) { return [item.id, effect, limit].join('/') }

  // During a filter change keep one previous preview in place until its
  // replacement is ready. A different photo must never inherit that image.
  prepare(keepPreview = false) {
    const wanted = new Map()
    const add = (item, effect, limit) => {
      const key = this.key(item, effect, limit)
      wanted.set(key, { key, id: item.id, effect, limit, revision: this.revision })
      return key
    }
    let next
    if (this.mode === 'grid') {
      for (const item of this.visible) add(item, 'Original', tileSize)
    } else if (this.selected) {
      // Start with a thumbnail that stays useful if the player steps through
      // several filters while the worker is busy. The next full-size render
      // then follows the latest selection, skipping superseded effects.
      if (this.mode === 'filters' && !this.comparing) add(this.selected, this.applied, stripSize)
      next = add(this.selected, this.applied, previewSize)
      if (this.mode === 'filters') {
        for (const effect of filters) add(this.selected, effect, stripSize)
      }
    }
    this.rendering = !!next && !this.names.has(next)
    if (!this.rendering || !keepPreview) this.shown = next
    for (const [key, name] of this.names) {
      if (wanted.has(key) || key === this.shown) continue
      this.media.delete(name)
      this.names.delete(key)
    }
    this.wanted = wanted
    this.queue = Array.from(wanted.values()).filter(item => !this.names.has(item.key))
    if (!this.running) this.load()
  }

  finishPreview(key) {
    if (this.shown !== key) {
      this.media.delete(this.names.get(this.shown))
      this.names.delete(this.shown)
    }
    this.shown = key
    this.rendering = false
  }

  registerPreview(data) {
    const name = 'preview-' + ++this.serial + '.png'
    this.media.set(name, data)
    return name
  }

  async load() {
    this.running = true
    try {
      while (this.active && this.queue.length) {
        const request = this.queue.shift()
        if (request.revision !== this.revision || this.names.has(request.key)) continue
        const current = () => this.active && request.revision === this.revision && this.wanted.has(request.key)
        try {
          const data = await this.photos.request('preview', request)
          if (!current()) continue
          const name = this.registerPreview(data)
          this.names.set(request.key, name)
          if (request.limit === previewSize) this.finishPreview(request.key)
        } catch {
          if (!current()) continue
          if (request.limit === previewSize) this.finishPreview(undefined)
          if (request.limit === tileSize) this.message ||= 'Couldn’t load a thumbnail. Refresh Gallery to try again.'
          else this.message = 'Couldn’t open this photo. Return to the grid and refresh.'
          this.clean = false
        }
        this.repaint()
      }
    } finally { this.running = false }
  }

  view() {
    const describe = (photo, format = dateFormat) => ({
      label: label(photo.origin), effect: photo.effect, date: stamp(photo, format),
      game: photo.origin.source === 'Game', originVersion: photo.origin.version,
      dimensions: photo.width + ' × ' + photo.height, version: photo.consoleVersion
    })
    const large = this.selected ? { ...describe(this.selected, precise), image: this.large } : null
    return { mode: this.mode, order: orders[this.order], total: this.items.length, page: this.page, pages: this.pages,
      selected: this.cursor, indexing: this.indexing, message: this.message, skipped: this.skipped,
      saving: this.saving, rendering: this.rendering, canSave: this.canSave, clean: this.clean, comparing: this.comparing,
      current: this.effect, large,
      tiles: this.visible.map(item => ({ ...describe(item), image: this.names.get(this.key(item, 'Original', tileSize)) })),
      filters: this.selected && this.mode === 'filters' ? filters.map(effect => ({
        effect, image: this.names.get(this.key(this.selected, effect, stripSize))
      })) : [] }
  }

  focus(index) {
    if (index < 0 || index >= this.items.length || index === this.cursor) return
    const page = this.page
    this.cursor = index
    if (this.mode !== 'grid') this.message = ''
    else if (this.page === page) return
    this.prepare()
  }

  async save() {
    if (!this.canSave) return
    this.saving = true
    this.message = ''
    this.repaint()
    const id = this.selected.id
    const revision = this.revision
    try {
      const photo = await this.photos.request('copy', { id, effect: this.applied })
      const keep = this.active && this.revision === revision && this.mode === 'filters' && this.selected?.id === id
      if (keep) this.mode = 'viewer'
      this.include(photo, keep)
      this.feedback('Copy saved', true)
    } catch {
      if (this.active && this.revision === revision) this.message = 'Couldn’t save a copy. The original is unchanged.'
      this.feedback('Couldn’t save copy', false)
    } finally {
      this.saving = false
      this.repaint()
    }
  }

  async command(key) {
    if (this.saving || !this.active) return
    if (key === 'refresh') return this.refresh()
    if (this.clean && ['close', 'hideControls', 'back', 'select'].includes(key)) {
      this.clean = false
      return
    }
    if ((key === 'close' || key === 'hideControls') && this.large) {
      this.clean = true
      return
    }
    const step = ['left', 'up', 'previous'].includes(key) ? -1 : 1
    const sideways = ['left', 'right', 'previous', 'next'].includes(key)
    if (this.mode === 'grid') {
      if (key === 'back') return 'exit'
      if (key === 'details' || key === 'sortBack') {
        this.order = wrap(this.order + (key === 'details' ? 1 : -1), orders.length)
        this.arrange(this.items)
        return
      }
      if (!this.items.length) return
      if (key === 'up') return this.focus(this.cursor - 3)
      if (key === 'down' && (Math.floor(this.cursor / 3) + 1) * 3 < this.items.length) {
        return this.focus(Math.min(this.items.length - 1, this.cursor + 3))
      }
      if (key === 'previous' || key === 'next') {
        if (this.page + step >= 0 && this.page + step < this.pages) {
          this.focus(Math.min(this.items.length - 1, this.cursor + step * pageSize))
        }
        return
      }
      if (sideways) return this.focus(this.cursor + step)
      if (/^(click|hover)-photo-[0-5]$/.test(key)) {
        const index = Number(key.at(-1))
        if (!this.visible[index]) return
        const cursor = this.page * pageSize + index
        if (key.startsWith('hover-')) return this.focus(cursor)
        this.cursor = cursor
      } else if (key !== 'select') return
      this.mode = 'viewer'
    } else if (this.mode === 'viewer') {
      if (key === 'back') this.grid()
      else if (sideways) return this.focus(wrap(this.cursor + step, this.items.length))
      else if (key === 'select' && this.large) this.mode = 'filters'
      else return
    } else {
      if (key === 'back') {
        this.mode = 'viewer'
        this.comparing = false
      } else if (key === 'details') this.comparing = !this.comparing
      else if (key === 'select') {
        if (!this.comparing) return this.save()
        this.comparing = false
      } else if (sideways || /^click-filter-[0-7]$/.test(key)) {
        const effect = sideways ? wrap(this.effect + step, filters.length) : Number(key.at(-1))
        if (effect === this.effect && !this.comparing) return
        this.effect = effect
        this.comparing = false
      } else return
    }
    this.message = ''
    this.prepare(true)
  }
}

module.exports = { Gallery }
