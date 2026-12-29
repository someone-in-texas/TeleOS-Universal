'use strict'
const { createHash } = require('node:crypto')
const { GameInputs } = require('../input/frames.cjs')
const { rumbleRequest } = require('../input/motor.cjs')
const { levels } = require('../input/switch-output.cjs')
const { FileChoosers } = require('./choosers.cjs')

// The Mac store key uses the first half of SHA-256 with custom UUID version
// and RFC variant bits. This is only an ID, never a Mac storage location.
function storeID(id) {
  const bytes = createHash('sha256').update('teleos.cartridge.' + id).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  return [bytes.subarray(0, 4), bytes.subarray(4, 6), bytes.subarray(6, 8),
    bytes.subarray(8, 10), bytes.subarray(10)].map(part => part.toString('hex')).join('-')
}

function options(metadata, immersive) {
  const { id, maxPlayers, panel, windowedOnly, managed, rawHoripad } = metadata
  return { id, maxPlayers, panel, windowedOnly, managed, rawHoripad, immersive,
    maxRumbleTime: 5000, switchRumbleMagnitudes: levels, frames: [null, null, null, null] }
}

function owned(contents, access, event) {
  if (contents.isDestroyed() || event.sender !== contents) return false
  const frame = event.senderFrame
  return !!frame && frame === contents.mainFrame && !frame.detached &&
    frame.url === contents.getURL() && access.document(frame.url)
}

function trackEditing(guest) {
  const { contents, access } = guest
  guest.editing = false
  contents.ipc.on('document:editing', (event, ...args) => {
    if (guest.closed || guest.closing || guest.failure || args.length !== 1 ||
        typeof args[0] !== 'boolean' || !owned(contents, access, event)) return
    guest.editing = args[0]
  })
  contents.on('did-start-navigation', details => {
    if (details.isMainFrame && !details.isSameDocument) guest.editing = false
  })
}

function deadline(operation, milliseconds, reason, cancellation) {
  let alarm
  const timeout = new Promise((resolve, reject) => {
    alarm = setTimeout(() => reject(new Error(reason)), milliseconds)
  })
  const contenders = [operation, timeout]
  if (cancellation) contenders.push(cancellation)
  return Promise.race(contenders).finally(() => clearTimeout(alarm))
}

class GameSession {
  // The browser can leave startup commands outstanding after cancellation.
  // Release the caller immediately and ignore any late completion.
  #stopped = Promise.withResolvers()

  constructor(contents, cartridge, callbacks = {}) {
    this.contents = contents
    this.access = cartridge.access
    this.metadata = cartridge.metadata
    this.callbacks = callbacks
    this.playerCount = this.metadata.maxPlayers
    this.inputs = new GameInputs(this.playerCount)
    this.ready = false
    this.suspended = false
    this.closing = false
    this.immersive = false
    this.failure = null
    this.initialPending = false
    this.choosers = new FileChoosers(this, callbacks.files)
    if (callbacks.saves) {
      const { GameSaves } = require('../saves/session.cjs')
      this.saves = new GameSaves(this, callbacks.saves, owned, deadline)
    }
    trackEditing(this)
    contents.ipc.on('game:initial', (event, ...args) => {
      // This synchronous request only copies bounded in-memory fields.
      // Answer every request, including rejected or detached senders.
      let result = null
      try {
        if (!args.length && this.initialPending && !this.closing && !this.failure &&
            owned(contents, this.access, event)) {
          this.initialPending = false
          const config = options(this.metadata, this.immersive)
          if (this.saves) config.saves = this.saves.options
          config.frames = this.inputs.resume().slice()
          result = { config, suspended: this.suspended }
        }
      } catch { /* Frame retired while reading its identity. */ }
      event.returnValue = result
    })
    contents.ipc.on('game:request', (event, ...args) => this.receive(event, args))
    contents.ipc.handle('game:rumble', (event, ...args) => this.rumble(event, args))
    contents.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.initialPending = false
        this.ready = false
        this.saves?.end()
        this.callbacks.stopRumble?.()
      }
    })
    contents.on('did-navigate', () => {
      if (this.closing || this.failure || !this.access.document(contents.getURL())) return
      try { this.saves?.start() } catch (error) { this.failed(error); return }
      this.ready = false
      this.initialPending = true
      this.playerCount = this.metadata.maxPlayers
      this.inputs.reset(this.playerCount)
      this.callbacks.players?.(this.playerCount)
    })
    contents.on('did-finish-load', () => {
      this.initialPending = false
      if (this.closing || this.failure || !this.access.document(contents.getURL())) return
      this.ready = true
      if (this.suspended) this.#send('suspend').catch(error => this.failed(error))
      else {
        this.#refresh().catch(error => this.failed(error))
        this.beginSaves().catch(error => this.failed(error))
      }
      this.displayMode(this.immersive).catch(error => this.failed(error))
    })
    contents.on('render-process-gone', () => this.failed(new Error('Game renderer exited')))
    contents.on('preload-error', () => this.failed(new Error('Game API preload failed')))
  }

  failed(error) {
    if (this.closing || this.failure) return
    this.failure = error
    this.saves?.end(true)
    this.#stopped.resolve()
    this.ready = false
    this.callbacks.stopRumble?.()
    this.callbacks.failure?.(error)
  }

  async rumble(event, args) {
    if (this.closing || this.failure || this.suspended || !this.ready || !this.callbacks.rumble ||
        args.length !== 1 || !owned(this.contents, this.access, event)) return 'preempted'
    const request = rumbleRequest(args[0])
    if (!request || request.index >= this.playerCount ||
        this.inputs.sent[request.index]?.rumble?.id !== request.id) return 'preempted'
    try { return await this.callbacks.rumble(request) === true ? 'complete' : 'preempted' }
    catch { return 'preempted' }
  }

  receive(event, args) {
    if (this.closing || this.failure || args.length !== 1 || !owned(this.contents, this.access, event)) return
    const message = args[0]
    if (message === 'script-error') return this.failed(new Error('A cartridge startup script failed'))
    if (message === 'home' || message === 'controllers') {
      if (!this.suspended) this.callbacks.home?.(message === 'controllers')
      return
    }
    if (typeof message !== 'string' || !/^players:[1-4]$/.test(message)) return
    const count = Number(message.slice(-1))
    if (count > this.metadata.maxPlayers || count === this.playerCount) return
    this.playerCount = count
    this.inputs.limit(count)
    this.callbacks.stopRumble?.(count)
    this.callbacks.players?.(count)
    this.#refresh().catch(error => this.failed(error))
  }

  async load(fragment) {
    if (this.failure) throw this.failure
    if (this.closing) return
    try {
      const url = new URL(this.access.entry)
      if (fragment) url.hash = fragment
      const startup = async () => {
        await this.choosers.ensure()
        if (this.closing || this.failure) return
        await this.contents.loadURL(url.href)
        if (this.closing || this.failure) return
        const value = await this.contents.executeJavaScript('window.TeleOS?.id')
        if (value !== this.metadata.id) throw new Error('Missing game API at startup')
      }
      await deadline(startup(), 30000, 'Game loading timed out', this.#stopped.promise)
      if (this.failure) throw this.failure
    } catch (error) {
      if (this.closing && !this.failure) return
      if (!this.closing && !this.contents.isDestroyed()) this.contents.stop()
      this.failed(error)
      throw this.failure || error
    }
  }

  async #send(method, ...args) {
    if (this.contents.isDestroyed() || !this.access.document(this.contents.getURL())) return
    const values = args.map(value => JSON.stringify(value)).join(',')
    await this.contents.executeJavaScript('window.__teleos?.' + method + '(' + values + ')')
  }

  async displayMode(value) {
    if (value) this.choosers.invalidate()
    this.immersive = Boolean(value)
    if (this.ready && !this.closing) await this.#send('displayMode', this.immersive)
  }

  async #refresh() {
    if (this.closing || this.suspended || !this.ready) return
    const command = this.inputs.changes()
    if (command?.[0] === 'partial') {
      // Preserve untouched timestamps and short taps when several others change.
      await Promise.all(command[1].map(args => this.#send('inputAt', ...args)))
      return
    }
    if (command) await this.#send(...command)
  }

  async input(frames) {
    if (this.closing || this.failure) return
    this.inputs.update(frames)
    await this.#refresh()
  }

  async beginSaves() {
    if (this.saves && this.ready && !this.suspended && !this.closing && !this.failure &&
        this.callbacks.canBeginSaves?.() !== false) await this.#send('beginSaves')
  }

  async suspend() {
    if (this.closing || this.suspended) return
    this.choosers.invalidate()
    this.suspended = true
    this.callbacks.stopRumble?.()
    this.contents.setAudioMuted(true)
    if (this.saves) await this.saves.drain()
    if (this.ready && this.suspended && !this.closing) {
      await deadline(this.#send('suspend'), 1500, 'Suspend reply timed out')
    }
  }

  async resume() {
    if (this.closing || !this.suspended) return
    if (this.saves?.draining) await this.saves.draining
    if (this.closing || !this.suspended) return
    this.saves?.resume()
    this.suspended = false
    this.contents.setAudioMuted(false)
    if (this.ready) await this.#send('resume', this.inputs.resume())
    await this.beginSaves()
  }

  close() {
    if (this.closing) return this.finished
    this.closing = true
    this.#stopped.resolve()
    this.choosers.invalidate()
    this.callbacks.stopRumble?.()
    const finish = () => deadline(this.#send('close'), 1500, 'Close reply timed out')
    this.finished = (this.saves ? Promise.resolve(this.saves.drain()).then(finish) : finish())
      .catch(() => { this.callbacks.closeTimeout?.() })
      .finally(() => {
        this.saves?.end()
        if (!this.contents.isDestroyed()) {
          this.contents.session?.flushStorageData()
          this.contents.stop()
          this.contents.close({ waitForBeforeUnload: false })
        }
      })
    return this.finished
  }
}

module.exports = { GameSession, storeID, options, owned, deadline, trackEditing }
