'use strict'
const { openSwitch, listenSwitch, switchProfile } = require('./switch.cjs')

// Count OS aliases and direct endpoints per input profile. A fallback
// label is only a grouping key. It can never open a direct connection.
const settle = 350

class InputSources {
  #profiles
  #enabled
  #send
  #now
  #system = new Map()
  #direct = new Set()
  #output = new Map()
  #next = Infinity
  #closed = false

  constructor(profiles, send, now = () => performance.now(), selected = null) {
    this.#profiles = profiles
    const choices = selected && new Set(Array.isArray(selected) ? selected : [selected])
    const enabled = profiles.entries.filter(item =>
      (item.reader || (item.bundled && ['switch-pro', 'horipad'].includes(item.driver))) &&
      (!choices || choices.has(item)))
    this.#enabled = new Map(enabled.map(item => [item.id, item]))
    this.#send = send
    this.#now = now
  }

  // Each visible fallback gets a fresh connection, even if the physical
  // OS token survived a switch to direct input and back.
  #show(row) {
    const token = row.visible = Symbol()
    this.#output.set(token, row.add.token)
    this.#send({ ...row.add, token })
    if (row.power) this.#send({ ...row.power, token })
    if (row.state) this.#send({ ...row.state, token })
  }

  #hide(row) {
    if (!row.visible) return
    this.#send({ kind: 'drop', token: row.visible })
    this.#output.delete(row.visible)
    row.visible = null
  }

  outputToken(token) {
    if (!this.#closed) return typeof token === 'number' ? token : this.#output.get(token)
  }

  #schedule(id) {
    const ready = this.#now() + settle
    // Even a hidden OS endpoint can change the number of visible aliases.
    this.#next = Math.min(this.#next, ready)
    for (const row of this.#system.values()) {
      if (row.add.fallback !== id || row.visible) continue
      row.ready = ready
    }
  }

  #reconcile(id, now) {
    const rows = [...this.#system.values()].filter(row => row.add.fallback === id)
    let needed = rows.length
    for (const endpoint of this.#direct) {
      if (endpoint.active && endpoint.id === id) needed--
    }
    for (const row of rows) {
      if (!row.visible) continue
      if (needed > 0) needed--
      else this.#hide(row)
    }
    for (const row of rows) {
      if (needed <= 0) break
      if (row.visible) continue
      if (row.ready > now) this.#next = Math.min(this.#next, row.ready)
      else {
        this.#show(row)
        needed--
      }
    }
  }

  system(event) {
    if (this.#closed) return
    const { token, kind, fallback } = event
    if (kind === 'add' && this.#enabled.has(fallback)) {
      if (this.#system.has(token)) throw new Error('Duplicate controller connection')
      const ready = this.#now() + settle
      this.#system.set(token, { add: event, ready })
      this.#next = Math.min(this.#next, ready)
      return
    }
    const row = this.#system.get(token)
    if (!row) return this.#send(event)
    if (kind === 'drop') {
      this.#hide(row)
      this.#system.delete(token)
      this.#schedule(row.add.fallback)
    } else if (kind === 'state' || kind === 'power') {
      // Keep only the latest sample. Suppressed input cannot queue actions.
      row[kind] = event
      if (row.visible) this.#send({ ...event, token: row.visible })
    }
  }

  tick() {
    const now = this.#now()
    if (this.#closed || this.#next > now) return
    this.#next = Infinity
    for (const id of new Set([...this.#system.values()].map(row => row.add.fallback))) this.#reconcile(id, now)
  }

  // Personal mappings have no actuator or command channel.
  open(device, key = 0) {
    const profile = this.#profiles.direct(device)
    return this.#reader(profile, key, (id, bytes) => ({ frame: profile.reader.decode(id, bytes) }))
  }

  wireless(device, descriptor, key = 0, write) {
    const input = openSwitch(this.#profiles, device, descriptor)
    return this.#reader(switchProfile(input), key, bytes => input.read(bytes), input, write)
  }

  accepts(profile) {
    return !this.#closed && !!profile && this.#enabled.get(profile.id) === profile
  }

  listen(profile, descriptor, key) {
    const input = listenSwitch(this.#profiles, profile, descriptor)
    if (input) return this.#reader(profile, key, bytes => input.read(bytes), input)
  }

  // Preserve a working OS connection until the first real input frame.
  // A battery or subcommand reply alone never displaces it.
  #reader(profile, key, decode, wireless, write) {
    if (this.#closed || this.#direct.size >= 16 || !Number.isInteger(key) || key < 0 || key > 64) return
    if (!this.accepts(profile)) return
    const { id, gamepadID, switchLayout } = profile
    const endpoint = { id, token: Symbol(), active: false }
    this.#direct.add(endpoint)
    return Object.freeze({
      input: (...args) => {
        if (!this.#direct.has(endpoint)) return false
        const sample = decode(...args)
        if (!sample || (!sample.frame && !wireless)) return false
        if (!endpoint.active) {
          if (!sample.frame) return true
          endpoint.active = true
          this.#reconcile(id, -Infinity)
          const name = wireless ? 'wireless-' + id + '-' : 'reported-'
          this.#send({ kind: 'add', token: endpoint.token, key: key ? name + key : 0,
            profile: { gamepadID, switchLayout }, wireless, write, rumble: false })
        }
        if (wireless && (endpoint.power?.bars !== wireless.power?.bars ||
            endpoint.power?.status !== wireless.power?.status)) {
          endpoint.power = wireless.power
          this.#send({ kind: 'power', token: endpoint.token, ...(endpoint.power || { status: 0, percent: -1 }) })
        }
        if (sample.frame) this.#send({ kind: 'state', token: endpoint.token, frame: sample.frame,
          full: !!wireless && args[0][0] === 0x30 })
        else if (write) this.#send({ kind: 'reply', token: endpoint.token, sample })
        return true
      },
      close: () => {
        if (!this.#direct.delete(endpoint) || !endpoint.active) return
        this.#send({ kind: 'drop', token: endpoint.token })
        this.#schedule(id)
      }
    })
  }

  close() {
    if (this.#closed) return
    for (const endpoint of this.#direct) {
      if (endpoint.active) this.#send({ kind: 'drop', token: endpoint.token })
    }
    for (const row of this.#system.values()) this.#hide(row)
    this.#closed = true
    this.#direct.clear()
    this.#system.clear()
    this.#output.clear()
  }
}

module.exports = { InputSources }
