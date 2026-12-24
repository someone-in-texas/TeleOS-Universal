'use strict'
const { inventory } = require('./inventory.cjs')
const { checkUpdate, compatible } = require('./check.cjs')
const { read, save, record, history, resultFor } = require('./preferences.cjs')
const { policyLabel } = require('./manifest.cjs')

const day = 86400000
const damaged = 'Check this library’s update records and package folders. Existing files are unchanged.'
const unavailable = 'Couldn’t verify the public repository, branch or package. Check the source and try again later.'

// Scan only an already loaded library. A check replaces notices as a
// single transaction. A canceled job never commits partially read results.
class SoftwareUpdates {
  #job
  #review
  #nextDaily = 0
  #checked = new Map()

  constructor(library, { version, repository, allowed, changed, now = Date.now }) {
    this.library = library
    this.version = version
    this.repository = repository
    this.allowed = allowed
    this.changed = changed
    this.now = now
    this.refresh()
  }

  refresh() {
    this.stop()
    this.message = ''
    try {
      this.scan = inventory(this.library)
      this.data = read(this.library.storage)
      this.items = this.scan.items
      this.issues = this.scan.issues
    } catch { this.#invalid() }
  }

  #invalid() {
    this.stop()
    this.data = null
    this.items = []
    this.issues = []
    this.message = damaged
  }

  #store(fields) {
    try {
      this.data = save(this.library.storage, this.data, fields)
      return true
    } catch {
      this.#invalid()
      return false
    }
  }

  get busy() { return !!this.#job }
  get automatic() { return !!this.data?.automatic.length }
  get last() { return this.data?.last }
  get count() { return this.items.filter(item => this.detail(item).visible).length }
  get badge() {
    const count = this.count
    return count ? count + (count === 1 ? ' update' : ' updates') : ''
  }

  detail(item) {
    if (!this.items.includes(item)) return
    const { pending, hidden, muted, origin } = record(this.data, item)
    const checked = this.#checked.get(item.binding)
    const dismissed = pending !== null && pending.reminder === hidden
    const requires = pending && !compatible(this.version, pending.minimum ?? undefined) ? pending.minimum : null
    let label = '', status = checked === false ? 'Local copy' : checked ? 'Up to date' : 'Installed'
    if (pending) {
      label = pending.version && pending.version !== item.version ? pending.version : pending.commit.slice(0, 7)
      status = requires ? label + ' needs TeleOS ' + requires : 'Update to ' + label
    }
    return { label, status, pending, requires, muted, hidden: dismissed, origin,
      visible: !!pending && !muted && !dismissed, policy: policyLabel(item),
      automatic: this.data.automatic.includes(item.binding), issue: checked === false ? unavailable : '' }
  }

  toggle(item, setting) {
    if (this.busy || !this.items.includes(item) || !this.scan.current(item)) return false
    const row = { ...record(this.data, item) }
    if (setting === 'mute') row.muted = !row.muted
    else if (setting === 'hide' && row.pending) {
      row.hidden = row.hidden === row.pending.reminder ? null : row.pending.reminder
    } else return false
    return this.#store({ rows: [row] })
  }

  disable() {
    this.stop()
    return this.data && this.#store({ automatic: [] })
  }

  #valid(items) {
    return !!this.data && items.length > 0 && items.every(item => this.scan.current(item))
  }

  review(automatic = false, only) {
    this.cancel()
    if (this.busy || !this.repository || !this.allowed() || (automatic && only)) return
    const items = only ? [only] : this.items
    if (!this.#valid(items)) return
    const request = Object.freeze({ automatic, items: Object.freeze(items.slice()) })
    this.#review = request
    return request
  }

  cancel() { this.#review = null }

  stop() {
    this.cancel()
    const job = this.#job
    if (!job) return
    this.#job = null
    this.message = 'Stopped checking. Previous reminders are unchanged.'
    job.abort()
  }

  async approve(request) {
    const pending = this.#review
    this.cancel()
    if (!request || pending !== request || this.busy || !this.allowed() || !this.#valid(request.items)) return false
    if (request.automatic && !this.#store({ automatic: request.items.map(item => item.binding) })) return false
    return this.#run(request.items)
  }

  async daily() {
    const now = this.now()
    if (!this.automatic || !this.repository || this.busy || this.#review || now < this.#nextDaily ||
        (this.last !== null && now - this.last < day) || !this.allowed()) return false
    const selected = this.items.filter(item => this.data.automatic.includes(item.binding))
    if (!selected.length) return false
    if (!this.#valid(selected)) {
      this.refresh()
      return false
    }
    return this.#run(selected)
  }

  async #run(items) {
    const job = new AbortController()
    this.#job = job
    this.#nextDaily = this.now() + day
    const signal = AbortSignal.any([job.signal, AbortSignal.timeout(120000)])
    const active = () => this.#job === job && !signal.aborted && this.allowed()
    const rows = [], checked = new Map()
    try {
      for (const item of items) {
        this.message = 'Checking ' + item.title + '…  ' + (rows.length + 1) + ' of ' + items.length
        this.changed()
        if (!active() || !this.scan.current(item)) return false
        let result
        try {
          const service = this.repository({ source: item.source, kind: item.kind }, signal)
          result = await checkUpdate(item, service, { ...history(this.data, item), hostVersion: this.version, signal })
        } catch { /* Keep paths, response bodies and transport errors out of the UI. */ }
        if (!active()) return false
        checked.set(item.binding, !!result)
        rows.push(resultFor(this.data, item, result))
      }
      if (!active() || !this.#valid(items)) return false
      if (!this.#store({ rows, last: this.now() })) {
        this.changed()
        return false
      }
      for (const [key, value] of checked) this.#checked.set(key, value)
      this.message = [...checked.values()].includes(false) ? 'Some sources couldn’t be checked.' :
        this.badge || 'Check complete. No new reminders.'
      return true
    } finally {
      if (this.#job === job) {
        this.#job = null
        if (this.message.startsWith('Checking ')) this.message = 'Check interrupted. Review the sources again.'
        this.changed()
      }
    }
  }
}

module.exports = { SoftwareUpdates }
