'use strict'
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')

const finished = 'Search finished. Use Bluetooth Settings if your controller needs pairing.'
const unavailable = 'Paired controllers are unavailable. Check permissions or use Bluetooth Settings.'
const unchanged = 'Connection unchanged. Wake the controller or use Bluetooth Settings.'
const again = 'The controller list changed. Check the new list before trying again.'
const timing = {
  now: () => performance.now(),
  after: (ms, fn) => setTimeout(fn, ms),
  cancel: id => clearTimeout(id),
  wait: (ms, signal) => delay(ms, undefined, { signal })
}

function classic(info) {
  const code = info?.classOfDevice
  return info?.paired === true && typeof info.connected === 'boolean' &&
    Number.isInteger(code) && code >= 0 && code < 0x1000000 && [0x0504, 0x0508].includes(code & 0x1ffc)
}

function title(name, key) {
  if (typeof name !== 'string' || name.length > 512) return 'Game controller'
  const label = name.normalize().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim()
  if (label === key || /(?:[a-f0-9]{2}[: _-]?){5}[a-f0-9]{2}/i.test(label)) return 'Game controller'
  return Array.from(label).slice(0, 50).join('') || 'Game controller'
}

// Identities are private to the adapter. Give Home a fresh opaque action
// each time. A click from an older scan must never name the next device.
function inventory(devices) {
  if (!Array.isArray(devices) || devices.length > 128) throw new Error(unavailable)
  const identities = new Set()
  const pads = []
  for (const item of devices) {
    if (!classic(item)) continue
    const { key, classOfDevice, connected } = item
    if (typeof key !== 'string' || !key || key.length > 256 || /[\p{Cc}\p{Cf}]/u.test(key) ||
        identities.has(key) || pads.length >= 32) throw new Error(unavailable)
    identities.add(key)
    pads.push({ key, classOfDevice, connected, name: title(item.name, key), action: 'pair-' + randomUUID() })
  }
  return pads
}

class PairedControllers {
  #adapter
  #notify
  #clock
  #panel
  #pending
  #pads = []
  #closed = false
  #message = ''

  constructor(adapter, notify, clock = timing) {
    this.#adapter = adapter
    this.#notify = notify
    this.#clock = clock
  }

  get scanning() { return this.#pending?.kind === 'search' }
  get busy() { return !!this.#pending }
  get searchable() { return !!this.#adapter.search }
  get available() { return !!this.#adapter.list }
  get settings() { return !!this.#adapter.settings }
  get message() { return this.#message }

  rows() {
    return this.#pads.map(({ key, name, connected, action }) => {
      const position = connected ? this.#adapter.seat?.(key) : undefined
      const seat = Number.isInteger(position) && position >= 0 && position < 4 ? position : undefined
      const label = seat === undefined ? name : 'Player ' + (seat + 1) + ' · ' + name
      const canChange = !!this.#adapter.change
      const value = canChange ? connected ? 'Disconnect' : 'Connect' : connected ? 'Connected' : 'Paired'
      return { key: action, label, value, seat, disabled: this.busy || !canChange }
    })
  }

  // Only the visible, active, windowed desktop panel owns a request.
  sync(panel) {
    if (this.#closed || !['controllers', 'paired', 'player', 'settings'].includes(panel?.key)) panel = undefined
    if (this.#panel === panel) return
    this.#panel = panel
    this.#pads = []
    this.#message = ''
    this.#stop()
  }

  close() {
    this.#closed = true
    this.sync()
  }

  #stop() {
    const job = this.#pending
    if (!job) return
    this.#pending = undefined
    this.#clock.cancel(job.timer)
    job.control.abort()
  }

  #begin(kind, message, ms) {
    const control = new AbortController()
    const job = this.#pending = { kind, control, signal: control.signal, deadline: this.#clock.now() + ms }
    // A host call may ignore cancellation. Release its caller on timeout or panel change.
    job.stopped = new Promise(resolve => job.signal.addEventListener('abort', () => resolve(), { once: true }))
    job.timer = this.#clock.after(ms, () => this.#timeout(job))
    this.#message = message
    this.#notify()
    return job
  }

  #timeout(job) {
    if (this.#pending !== job) return
    this.#pads = []
    this.#finish(job, this.scanning ? finished : 'Request timed out. Try Bluetooth Settings.')
  }

  #active(job) {
    if (this.#pending !== job) return false
    if (this.#clock.now() >= job.deadline) this.#timeout(job)
    return this.#pending === job
  }

  #finish(job, message) {
    if (this.#pending !== job) return
    this.#stop()
    this.#message = message
    this.#notify()
  }

  async discover(join = false) {
    if (this.#panel?.key !== 'controllers' || !this.searchable) return
    if (this.scanning && !join) return this.#finish(this.#pending, 'Search stopped.')
    if (this.busy) return
    const job = this.#begin('search', 'Press a button to wake a paired controller.', 25000)
    try {
      if (!this.#active(job)) return
      await Promise.race([this.#adapter.search(job.signal), job.stopped])
      this.#finish(job, finished)
    } catch {
      this.#finish(job, 'Search unavailable. Try Bluetooth Settings.')
    }
  }

  connected() {
    if (this.scanning) this.#finish(this.#pending, 'Controller connected.')
  }

  async openSettings() {
    if (!this.#panel || !this.settings || this.busy) return
    const job = this.#begin('settings', 'Opening Bluetooth Settings…', 5000)
    try {
      if (!this.#active(job)) return
      const opened = await Promise.race([this.#adapter.settings(job.signal), job.stopped])
      this.#finish(job, opened === true ? '' : 'Open Bluetooth Settings on your desktop.')
    } catch {
      this.#finish(job, 'Open Bluetooth Settings on your desktop.')
    }
  }

  async refresh(action) {
    if (this.#panel?.key !== 'paired' || !this.available || this.busy) return
    const prior = this.#pads.find(pad => pad.action === action)
    if (action !== undefined && (!prior || !this.#adapter.change)) return
    const message = !prior ? 'Checking paired controllers…' : prior.connected ?
      'Disconnecting…' : 'Connecting… Wake the controller with a button.'
    const job = this.#begin(prior ? 'change' : 'list', message, prior ? 18000 : 5000)
    try {
      if (!this.#active(job)) return
      const list = async () => inventory(await Promise.race([this.#adapter.list(job.signal), job.stopped]))
      let pads = await list()
      if (!this.#active(job)) return
      let result
      if (prior) {
        const current = pads.find(item => item.key === prior.key)
        if (!current || current.classOfDevice !== prior.classOfDevice || current.connected !== prior.connected ||
            current.name !== prior.name) {
          result = again
        } else {
          const expected = Object.freeze({ key: current.key, connected: current.connected,
            classOfDevice: current.classOfDevice })
          const changed = await Promise.race([this.#adapter.change(expected, job.signal), job.stopped])
          if (!this.#active(job)) return
          await this.#clock.wait(600, job.signal)
          if (!this.#active(job)) return
          pads = await list()
          if (!this.#active(job)) return
          const next = pads.find(item => item.key === prior.key && item.classOfDevice === prior.classOfDevice)
          result = changed === true && next && next.connected !== prior.connected ?
            prior.connected ? 'Disconnected. Press a button to wake it.' : 'Bluetooth link connected.' : unchanged
        }
      }
      this.#pads = pads
      this.#finish(job, result || (!pads.length ? 'No paired Classic Bluetooth gamepads found.' :
        this.#adapter.change ? 'Select a controller to connect or disconnect. Pairing is preserved.' :
          'Use Bluetooth Settings to connect or disconnect.'))
    } catch {
      if (!this.#active(job)) return
      this.#pads = []
      this.#finish(job, unavailable)
    }
  }
}

module.exports = { classic, PairedControllers }
