'use strict'
const { effects, orders, ordered, label } = require('./format.cjs')
const filters = effects.slice(1)
const pageSize = 6
const wrap = (value, count) => (value + count) % count
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
const stamp = p => dateFormat.format(new Date(p.capturedAt + p.offset * 1000))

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
  get large() { return this.selected && this.names.get(this.key(this.selected, this.applied, 4096)) }
  get canSave() { return this.mode === 'filters' && !this.comparing && !this.saving && !!this.large && !this.indexing }

  grid() {
    this.clean = false
    this.comparing = false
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
      if (revision === this.revision) this.message = 'Couldn’t read MyPhotos. Refresh to try again.'
    } finally {
      if (revision === this.revision) {
        this.indexing = false
        this.repaint()
      }
    }
  }

  arrange(items, id) {
    this.items = ordered(items, orders[this.order])
    this.cursor = this.items.findIndex(item => item.id === id)
    if (this.cursor < 0) {
      this.cursor = 0
      this.grid()
    }
    this.prepare()
  }

  include(meta, select = false) {
    if (!this.active) return
    const keep = select ? meta.id : this.selected?.id || meta.id
    const items = this.items.filter(item => item.id !== meta.id)
    this.arrange([...items, meta], keep)
    if (this.indexing) this.refresh()
  }

  key(item, effect, limit) { return [item.id, effect, limit].join('/') }

  // Keep only this page or one full preview and its filter strip. Replace
  // pending requests on movement. Late work cannot replace a newer image.
  prepare() {
    const wanted = new Map()
    const add = (item, effect, limit) => {
      const key = this.key(item, effect, limit)
      wanted.set(key, { key, id: item.id, effect, limit, revision: this.revision })
    }
    if (this.mode === 'grid') {
      for (const item of this.visible) add(item, 'Original', 600)
    } else if (this.selected) {
      add(this.selected, this.applied, 4096)
      if (this.mode === 'filters') {
        for (const effect of filters) add(this.selected, effect, 224)
      }
    }
    for (const [key, name] of this.names) {
      if (wanted.has(key)) continue
      this.media.delete(name)
      this.names.delete(key)
    }
    this.wanted = wanted
    this.queue = Array.from(wanted.values()).filter(item => !this.names.has(item.key))
    if (!this.running) this.load()
  }

  async load() {
    this.running = true
    try {
      while (this.active && this.queue.length) {
        const request = this.queue.shift()
        if (this.names.has(request.key)) continue
        const current = () => this.active && request.revision === this.revision && this.wanted.has(request.key)
        try {
          const data = await this.photos.request('preview', request)
          if (!current()) continue
          const name = 'preview-' + ++this.serial + '.png'
          this.media.set(name, data)
          this.names.set(request.key, name)
        } catch {
          if (!current()) continue
          this.message = 'Couldn’t open this photo. Return to the grid and refresh.'
          this.clean = false
        }
        this.repaint()
      }
    } finally { this.running = false }
  }

  view() {
    const describe = photo => ({
      label: label(photo.origin), effect: photo.effect, date: stamp(photo),
      dimensions: photo.width + ' × ' + photo.height, version: photo.consoleVersion
    })
    const large = this.selected ? { ...describe(this.selected), image: this.large } : null
    return { mode: this.mode, order: orders[this.order], total: this.items.length, page: this.page, pages: this.pages,
      selected: this.cursor, indexing: this.indexing, message: this.message, skipped: this.skipped,
      saving: this.saving, canSave: this.canSave, clean: this.clean, comparing: this.comparing,
      current: this.effect, large,
      tiles: this.visible.map(item => ({ ...describe(item), image: this.names.get(this.key(item, 'Original', 600)) })),
      filters: this.selected && this.mode === 'filters' ? filters.map(effect => ({
        effect, image: this.names.get(this.key(this.selected, effect, 224))
      })) : [] }
  }

  focus(index) {
    if (index < 0 || index >= this.items.length) return
    this.cursor = index
    this.message = ''
    this.prepare()
  }

  async save() {
    if (!this.canSave) return
    this.saving = true
    this.repaint()
    const id = this.selected.id
    try {
      const photo = await this.photos.request('copy', { id, effect: this.applied })
      const keep = this.active && this.mode === 'filters' && this.selected?.id === id
      if (keep) this.mode = 'viewer'
      this.include(photo, keep)
      this.feedback('Copy saved', true)
    } catch {
      if (this.active) this.message = 'Couldn’t save a copy. The original is unchanged.'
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
        this.focus(this.page * pageSize + index)
        if (key.startsWith('click-')) key = 'select'
      }
      if (key === 'select') this.mode = 'viewer'
    } else if (this.mode === 'viewer') {
      if (key === 'back') this.grid()
      if (sideways) return this.focus(wrap(this.cursor + step, this.items.length))
      if (key === 'select' && this.large) this.mode = 'filters'
    } else {
      if (key === 'back') {
        this.mode = 'viewer'
        this.comparing = false
      } else if (key === 'details') this.comparing = !this.comparing
      else if (key === 'select') {
        if (!this.comparing) return this.save()
        this.comparing = false
      } else if (sideways || /^click-filter-[0-7]$/.test(key)) {
        this.effect = sideways ? wrap(this.effect + step, filters.length) : Number(key.at(-1))
        this.comparing = false
      }
    }
    this.prepare()
  }
}

module.exports = { Gallery }
