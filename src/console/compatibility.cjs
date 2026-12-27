'use strict'
const path = require('node:path')
const { publish } = require('../saves/transfer.cjs')
const { external } = require('../host/transfers.cjs')
const { deadline } = require('../runtime/session.cjs')
const { StarTrail } = require('./trial.cjs')
const { createReport, preview } = require('./compatibility-report.cjs')
const { environments } = require('./compatibility-panels.cjs')

const filename = 'TeleOS-Compatibility.json'
const navigation = ['up', 'down', 'left', 'right', 'select', 'wheelNext', 'wheelPrevious']
const next = { play: 'display', display: 'audio', fullscreen: 'audio', audio: 'controller',
  heard: 'controller', controller: 'summary', received: 'reconnect', reconnect: 'summary', rejoined: 'summary' }
const measure = { display: 'fullscreen', heard: 'audio', received: 'controller', rejoined: 'reconnect' }

function writeReport(folder, text, report, excluded) {
  if (preview(report) !== text) throw new Error('Review the current report')
  external(path.join(folder, filename), excluded)
  publish(folder, filename, Buffer.from(text))
}

// One check owns exactly one menu layer and a short-lived game. It never
// replaces the current cartridge, suspended session, history or preferences.
class Compatibility {
  constructor(host, { choose, excluded, ozone, create = (host, actions) => new StarTrail(host, actions) }) {
    this.host = host
    this.menu = host.menu
    this.choose = choose
    this.excluded = excluded
    this.create = create
    this.report = createReport({ ozone })
    this.initialFull = host.menu.full
    this.step = 'intro'
    this.menu.show('compatibility', { check: this })
    this.layer = this.menu.layer
  }

  get active() { return !this.closed && this.layer === this.menu.layer && !this.host.ending }
  get playing() { return this.active && this.step === 'playing' && !!this.game }
  get desktop() {
    return this.active && this.host.active && !this.menu.desktopBlocked && !this.host.transitioning &&
      !this.host.sheetOpen && !this.host.window.isDestroyed() && !this.host.window.isFullScreen()
  }

  page(step, note = '', focus) {
    if (!this.active) return
    this.note = note
    this.step = step
    this.waiting = false
    this.layer.focus = this.menu.items.find(item => item.key === focus)?.key ?? this.menu.items[0]?.key
    this.host.present()
  }

  async dispose() {
    const game = this.game
    this.game = null
    if (game) {
      try { await game.close() } catch { this.report.automatic.resume = 'failed' }
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    this.text = null
    await this.dispose()
    if (this.menu.layer === this.layer) this.menu.back()
    if (this.host.compatibility === this) this.host.compatibility = null
  }

  async exit() {
    if (!this.active) return
    await this.dispose()
    if (!this.active) return
    if (this.step !== 'restore' && this.menu.full !== this.initialFull) return this.changeDisplay('exit')
    await this.close()
    this.host.present()
  }

  async failed() {
    if (!this.active || this.failing) return
    this.failing = true
    const automatic = this.report.automatic
    if (automatic.sandbox !== 'passed') automatic.sandbox = 'failed'
    else if (automatic.save !== 'passed') automatic.save = 'failed'
    else automatic.resume = 'failed'
    await this.dispose()
    this.page('failed', 'The game, save or resume check failed. Only temporary data was used.')
  }

  async start() {
    this.waiting = true
    this.host.present()
    try {
      const game = this.game = this.create(this.host, {
        home: () => this.host.run(() => this.pause()),
        cancel: () => this.host.run(() => this.exit()),
        failure: () => this.host.run(() => this.game === game ? this.failed() : undefined)
      })
      const status = await game.start()
      if (!this.active || this.game !== game) return
      if (!status.sandbox) return this.failed()
      this.report.automatic.sandbox = 'passed'
      this.report.automatic.canvas = status.canvas ? 'passed' : 'failed'
      this.page('playing')
      if (!this.host.active) await this.pause()
    } catch { await this.failed() }
  }

  async pause() {
    if (!this.playing || this.waiting) return
    this.waiting = true
    const game = this.game
    game.show(false)
    try {
      const state = await game.pause()
      if (!this.active || game !== this.game) return
      if (!state.canvas) this.report.automatic.canvas = 'failed'
      if (state.failed || !state.paused) return this.failed()
      if (state.saved) this.report.automatic.save = 'passed'
      this.stars = state.stars
      if (state.stars === 3 && state.saved && state.resumed && this.resumed) {
        this.report.automatic.resume = 'passed'
        await this.dispose()
        return this.page('play')
      }
      this.page('paused')
    } catch { await this.failed() }
  }

  async resume() {
    this.waiting = true
    const game = this.game
    try {
      const state = await game.resume()
      if (!this.active || game !== this.game) return
      if (state.stars !== this.stars || this.stars === 2 && !state.resumed) return this.failed()
      if (this.stars === 2) this.resumed = true
      this.page('playing')
      if (!this.host.active) await this.pause()
    } catch { await this.failed() }
  }

  // This uses the console's normal, bounded display transition. Completion
  // arrives from the actual window event, including on a refused transition.
  changeDisplay(after) {
    this.pending = { after, expected: !this.menu.full }
    if (this.host.smoke || this.host.displayRequests.pending) return this.display(this.menu.full)
    return this.host.toggleFull()
  }

  display(full) {
    if (!this.pending || !this.active) return
    const { expected, after } = this.pending
    this.pending = null
    if (full !== expected) {
      if (after === 'preview') return this.page('preview', 'Couldn’t switch to a window. No file was saved.')
      if (after !== 'fullscreen') return this.page('restore')
      this.report.observed.fullscreen = 'failed'
      return this.page('audio', 'Full screen was unavailable.')
    }
    if (after === 'exit') return this.host.run(() => this.exit())
    this.page(after)
  }

  async tone() {
    this.waiting = true
    try {
      const ok = await deadline(this.host.contents.executeJavaScript('playCompatibilityTone()'), 1800, 'No audio')
      if (ok !== true) throw new Error()
      this.page('heard')
    } catch {
      this.report.observed.audio = 'failed'
      this.page('controller', 'The test chime could not play.')
    }
  }

  device(kind, index) {
    if (this.step !== 'reconnect' || index < 0) return
    if (kind === 'drop') { this.lost = true; this.joined = false }
    if (kind === 'add' && this.lost) this.joined = true
  }

  async save() {
    if (!this.desktop || !this.choose || this.step !== 'confirm') return
    this.waiting = true
    try {
      const result = await this.choose({ title: 'Choose a folder for ' + filename,
        properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'] })
      if (!this.desktop || !result || result.canceled || result.filePaths?.length !== 1) {
        return this.page('preview', 'Cancelled. Nothing was written.')
      }
      writeReport(result.filePaths[0], this.text, this.report, this.excluded)
      this.page('saved')
    } catch {
      this.page('preview', 'Couldn’t verify a new copy. Choose another local folder. Existing files are never replaced.')
    }
  }

  async dispatch(key, pad) {
    if (!this.active) return
    const { host, menu, step } = this
    menu.pad = pad
    if (key === 'back' || key === 'home') {
      if (key === 'home' && step === 'playing') return this.pause()
      if (!this.waiting && step === 'confirm') return this.page('preview')
      if (!this.waiting && step === 'preview') return this.page('summary')
      return this.exit()
    }
    if (this.playing) {
      if (!this.waiting && pad && key === 'select') {
        try { await this.game.select() } catch { await this.failed() }
      }
      return
    }
    if (['summary', 'preview'].includes(step) && ['left', 'right', 'previous', 'next'].includes(key)) {
      const up = key === 'left' || key === 'previous'
      return host.contents.executeJavaScript(up ? 'scrollCompatibility(-1)' : 'scrollCompatibility(1)')
    }
    if (!navigation.includes(key) && !/^(?:click|hover)-trial[A-Za-z]+$/.test(key)) return
    // ConsoleMenu verifies that a row is visible and enabled before returning
    // its action. Never allow a stale click from an earlier page to write.
    const action = menu.action(key, pad)
    if (action?.type !== 'compatibility') return host.present()
    const id = action.key
    if (id === 'trialCancel') return this.exit()
    if (this.waiting) return
    switch (id) {
      case 'trialEnvironment': {
        const types = Object.keys(environments)
        this.report.environment = types[(types.indexOf(this.report.environment) + 1) % types.length]
        return this.page(step, '', id)
      }
      case 'trialStart': return this.start()
      case 'trialResume': return this.resume()
      case 'trialAbandon':
        await this.dispose()
        return this.page('display')
      case 'trialContinue': return this.page('display')
      case 'trialSummary':
      case 'trialResults': return this.page('summary')
      case 'trialDisplay': return !pad && this.changeDisplay('fullscreen')
      case 'trialWindow': return !pad && this.changeDisplay('preview')
      case 'trialRestore': return !pad && this.changeDisplay('exit')
      case 'trialTone': return this.tone()
      case 'trialPad':
        if (pad && key === 'select' && menu.players.some(Boolean) && (step === 'controller' || this.joined)) {
          this.report.controller = 'gamepad'
          return this.page(step === 'controller' ? 'received' : 'rejoined')
        }
        return this.page(step, 'Use A on the controller, or choose Skip.')
      case 'trialYes':
      case 'trialNo':
      case 'trialSkip': {
        const check = measure[step] ?? step
        if (check === 'controller' && this.report.controller === 'unknown') {
          this.report.controller = menu.players.some(Boolean) ? 'gamepad' : menu.controllerMode ? 'none' : 'unknown'
        }
        this.report.observed[check] = id === 'trialYes' ? 'confirmed' : id === 'trialNo' ? 'failed' : 'skipped'
        const after = step === 'received' && id !== 'trialYes' ? 'summary' : next[step]
        if (step === 'fullscreen' && menu.full !== this.initialFull) return this.changeDisplay(after)
        return this.page(after)
      }
      case 'trialReview':
        this.text = preview(this.report)
        return this.page('preview')
      case 'trialExport': return !pad && this.desktop && this.page('confirm')
      case 'trialWrite': return !pad && this.save()
    }
  }
}

module.exports = { Compatibility, writeReport, filename }
