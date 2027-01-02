'use strict'
const { compareVersions } = require('../packages/identity.cjs')
const { inventory } = require('./inventory.cjs')
const { checkUpdate, compatible } = require('./check.cjs')
const { read, save, record, history, resultFor } = require('./preferences.cjs')
const { policyLabel } = require('./manifest.cjs')
const { pinnedListing } = require('./listing.cjs')
const { reminder } = require('./resolver.cjs')
const { sharedSelection } = require('./repository.cjs')

const day = 86400000
const damaged = 'Check this library’s update records and package folders. Existing files are unchanged.'
const unavailable = 'Couldn’t verify the public repository, branch or package. Check the source and try again later.'

// Scan only an already loaded library. A check replaces notices as a
// single transaction. A canceled job never commits partially read results.
class SoftwareUpdates {
  #job
  #review
  #login
  #nextDaily = 0
  #checked = new Map()

  constructor(library, { version, repository, catalog, allowed, changed, login, offline = false, now = Date.now }) {
    this.library = library
    this.#login = login
    this.version = version
    this.repository = repository
    this.catalog = catalog
    this.allowed = allowed
    this.offline = offline
    this.changed = changed
    this.now = now
    this.refresh()
  }

  refresh() {
    this.stop()
    this.message = ''
    try {
      this.scan = inventory(this.library, this.catalog?.lookup)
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
  get loginEnabled() { return this.#login && !!this.#login.approval }
  get automatic() { return !!this.data?.automatic.length }
  get needsReview() {
    return !!this.data && !this.automatic && this.library.storage.values.packageChecks === true
  }

  shouldAsk() {
    if (!this.data || this.automatic || this.busy) return false
    const choice = this.library.storage.values.packageChecks
    if (choice === undefined) return true
    if (typeof choice !== 'string') return false
    try { return compareVersions(this.version, choice) > 0 } catch { return false }
  }

  // Record a deferral on entry, including Back, closing the window and
  // quitting. A new build of the same version must not ask again.
  deferChecks() {
    return this.shouldAsk() && this.#store({ packageChecks: this.version })
  }

  chooseChecks(enabled) {
    return this.data && !this.automatic && !this.busy && typeof enabled === 'boolean' &&
      this.#store({ packageChecks: enabled })
  }

  get changedSources() {
    return this.automatic && this.data.automatic.some(key => !this.items.some(item => item.binding === key))
  }
  get last() { return this.data?.last }
  get count() { return this.items.filter(item => this.detail(item).visible).length }
  get badge() {
    const count = this.count
    return count ? count + (count === 1 ? ' update' : ' updates') : ''
  }

  // Muting Home reminders should not hide a checked offer in the shop.
  // This display lookup does no disk or network work. A check or install
  // must still revalidate the original registration, marker and files.
  shopOffer(spec, details) {
    if (spec?.rolling) {
      const installed = this.items.find(item => item.id === spec.expectedID && item.direct)
      if (installed && this.scan.recommended(installed, spec, details)) {
        return { commit: spec.commit, version: details.version, direct: true, installed: installed.commit }
      }
      return
    }
    const item = spec && this.items.find(item => this.scan.lists(item, spec))
    if (!item || item.commit === spec.commit) return
    const { pending } = this.detail(item)
    if (pending?.commit === spec.commit) return pending
  }

  shared(item) {
    const detail = this.detail(item)
    if (!detail?.pending || detail.requires || !this.scan.current(item)) return
    return sharedSelection(item, history(this.data, item), detail.pending)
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
    const needsLogin = !this.#accessible(item)
    const issue = needsLogin ? (this.#login ? 'Enable GitHub CLI access to check this private repository.' :
      'Restart with the GitHub CLI option to check this private repository.') :
      checked !== false ? '' : item.privateSource ? 'Check your GitHub CLI login and private repository access.' : unavailable
    return { label, status, pending, requires, muted, hidden: dismissed, origin, needsLogin, issue,
      visible: !!pending && !muted && !dismissed, policy: policyLabel(item),
      automatic: this.data.automatic.includes(item.binding) }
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

  #accessible(item) {
    return !item?.privateSource || !!(item.direct && this.#login?.approval)
  }

  #valid(items, { display = false } = {}) {
    if (!this.data || !this.canCheck(items) || !items.every(item => this.#accessible(item))) return false
    return display ? this.scan.review(items) : items.every(item => this.scan.current(item))
  }

  canCheck(items) {
    const eligible = items.filter(item => this.#accessible(item))
    return eligible.length > 0 && eligible.every(item => item && (item.pin ?
      typeof this.catalog?.reader?.() === 'function' && typeof this.catalog.verify === 'function' :
      typeof this.repository === 'function'))
  }

  // Catalogs and their pinned listings keep the public reader even when
  // the same check includes an independently approved direct package.
  #approval(items) {
    return items.some(item => !item.pin) ? this.#login?.approval : undefined
  }

  review(automatic = false, only) {
    this.cancel()
    if (this.busy || !this.allowed() || (automatic && only) || (this.offline && !automatic)) return
    const items = only ? [only] : this.items.filter(item => this.#accessible(item))
    if (!this.#valid(items, { display: true })) return
    const approval = this.#approval(items)
    const request = Object.freeze({ automatic, authenticated: !!approval, omitted: only ? 0 : this.items.length - items.length,
      items: Object.freeze(items.slice()) })
    this.#review = { request, approval }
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
    if (!request || pending?.request !== request || this.busy || !this.allowed() ||
        pending.approval !== this.#approval(request.items) || !this.#valid(request.items)) return false
    if (request.automatic && !this.#store({ automatic: request.items.map(item => item.binding) })) return false
    // Offline sessions may remember a deliberate source review, but
    // cannot turn that decision into a network request.
    if (this.offline) return request.automatic
    return this.#run(request.items, pending.approval)
  }

  async daily() {
    const now = this.now()
    if (this.offline || !this.automatic || this.busy || this.#review || now < this.#nextDaily ||
        (this.last !== null && now - this.last < day) || !this.allowed()) return false
    const selected = this.items.filter(item => this.#accessible(item) && this.data.automatic.includes(item.binding))
    if (!this.canCheck(selected)) return false
    if (!this.#valid(selected)) {
      this.refresh()
      return false
    }
    return this.#run(selected, this.#approval(selected))
  }

  // Verify one accepted catalog per check. Neither a new shop head nor
  // an upstream declared by the package can choose a different commit.
  async #pinned(item, verified, signal, active) {
    const reader = this.catalog.reader()
    if (typeof reader !== 'function') return
    if (!verified.has(item.pin.catalog)) {
      verified.set(item.pin.catalog, { reader, result: this.catalog.verify(item, { reader, signal, active }) })
    }
    const approval = verified.get(item.pin.catalog)
    await approval.result
    if (!active() || approval.reader !== reader || this.catalog.reader() !== reader) return
    const spec = this.scan.route(item)
    if (item.commit === spec.commit) return { release: item, available: false }
    const { release, snapshot } = await pinnedListing(spec, { reader, signal, installed: item })
    if (!active()) return
    await snapshot.recheck()
    if (this.catalog.reader() !== reader) return
    return { release, available: true, reminder: reminder({ ...item, policy: 'version' }, release) }
  }

  async #run(items, approval) {
    const job = new AbortController()
    this.#job = job
    this.#nextDaily = this.now() + day
    const signal = AbortSignal.any([job.signal, AbortSignal.timeout(120000)])
    const active = () => this.#job === job && !signal.aborted && this.allowed() && approval === this.#approval(items)
    const rows = [], checked = new Map(), verified = new Map()
    try {
      for (const item of items) {
        this.message = 'Checking ' + item.title + '…  ' + (rows.length + 1) + ' of ' + items.length
        this.changed()
        if (!active() || !this.scan.current(item)) return false
        let result
        try {
          if (item.pin) result = await this.#pinned(item, verified, signal, active)
          else {
            const request = { source: item.source, kind: item.kind }
            if (item.privateSource) request.privateSource = true
            if (item.tag) request.approved = { ...item.tag, version: item.version }
            const inspect = (send, current) => {
              // Unlocking a credential store can take time. Repeat the
              // selection check before issuing the first signed request.
              if (!active() || (approval && !this.scan.current(item))) return
              const service = this.repository(request, current, send)
              return checkUpdate(item, service, { ...history(this.data, item), hostVersion: this.version, signal: current })
            }
            result = approval ? await this.#login.withRepository(item.source, approval, signal, inspect) :
              await inspect(undefined, signal)
          }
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
      this.message = [...checked.values()].includes(false) ? 'Some sources couldn’t be checked.' : ''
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
