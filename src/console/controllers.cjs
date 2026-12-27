'use strict'
const path = require('node:path')
const { prepare } = require('../../tools/pads.cjs')
const { ControllerHub } = require('../input/hub.cjs')
const { PadService } = require('../input/service.cjs')
const { usbProfile } = require('../input/usb.cjs')
const { ReportService } = require('../input/report-service.cjs')
const { InputSources } = require('../input/sources.cjs')
const { Notice, playerHint } = require('./notice.cjs')
const { padCommand, feedback } = require('./feedback.cjs')
const { controlsAvailable } = require('./commands.cjs')

class Controllers {
  readers = new Map()

  constructor(desktop) {
    this.desktop = desktop
    this.hub = new ControllerHub({
      output: (token, ...args) => {
        const device = this.sources ? this.sources.outputToken(token) : token
        return device ? this.service.rumble(device, ...args) : Promise.resolve(false)
      },
      changed: (kind, index) => this.changed(kind, index),
      action: (...args) => this.action(...args).catch(desktop.fail),
      frames: frames => this.frames(frames),
      hint: (index, shown) => this.hint(index, shown)
    })
  }

  async open(bundled) {
    const { desktop } = this
    const flag = desktop.smoke ? '--virtual-controllers=' : '--controllers='
    const value = process.argv.find(arg => arg.startsWith(flag))
    if (!value && !bundled) return
    if (value && bundled) throw new Error('Use one controller source')
    const { app } = require('electron')
    this.mode = desktop.smoke ? 'virtual' : 'devices'
    const config = bundled ? bundled(app.getPath('temp')) :
      prepare(this.mode, value.slice(flag.length), app.getPath('temp'), path.resolve(desktop.root, '../../..'))
    if (config.mode !== this.mode) throw new Error('Unexpected controller mode')
    this.config = config
    this.overlay = new Notice(desktop, 'player')
    config.profiles = desktop.menu.home.inputProfiles
    const usb = process.argv.find(arg => arg.startsWith('--usb-profile='))
    const wireless = process.argv.includes('--switch-input')
    if (usb || wireless) {
      if (desktop.smoke) throw new Error('Hardware input disabled during checks')
      try { this.selectReports(usb?.slice('--usb-profile='.length), wireless) } catch {
        this.mode = null
        desktop.toast('Controller profile unavailable. Check the selected mappings and restart.')
        return
      }
    }
    if (config.profiles.rules().length > 256) {
      this.mode = null
      desktop.toast('Controller input needs 256 or fewer profile matches.')
      if (desktop.smoke) throw new Error('Too many profile matches')
      return
    }
    this.service = new PadService(config, event => {
      if (event.kind === 'motor') {
        if (desktop.smoke) {
          this.lastOutput = event
          this.inspectMotor?.(event)
        }
      } else if (this.sources) this.sources.system(event)
      else this.hub.event(event)
    }, () => this.failed())
    if (!await this.service.started) return
    if (this.sources) await this.openReports()
    if (!this.mode) return
    this.changed('ready')
    this.repeat = setInterval(() => {
      this.sources?.tick()
      this.hub.tick()
      desktop.menu.packages?.tick()
    }, 16)
  }

  selectReports(digest, wireless) {
    if (this.sources || this.hub.devices.size ||
        this.config.mode !== (this.desktop.smoke ? 'virtual' : 'devices')) throw new Error('Invalid report mode')
    const home = this.desktop.menu.home
    const selected = wireless ? home.inputProfiles.entries.filter(profile =>
      profile.bundled && ['horipad', 'switch-pro'].includes(profile.driver)) : []
    if (wireless && !selected.length) throw new Error('No bundled Switch profile')
    if (digest !== undefined) selected.push(usbProfile(home, digest))
    if (!selected.length) throw new Error('No report profile selected')
    this.mappings = selected
    this.usbDigest = digest
    this.sources = new InputSources(home.inputProfiles, event => this.hub.event(event), undefined, selected)
  }

  async openReports() {
    if (!this.sources || this.readers.size || !this.mode) throw new Error('Invalid report request')
    const { desktop } = this
    const active = desktop.menu.switchInputs = new Set()
    const started = await Promise.all(this.mappings.map(async mapping => {
      const { id } = mapping
      const usb = mapping.driver === 'hid'
      let failed = false
      const reader = new ReportService(this.config, mapping, this.sources, () => {
        failed = true
        if (usb) desktop.menu.usbProfile = null
        else active.delete(id)
        if (desktop.ending || !this.mode) return
        if (desktop.smoke) return desktop.fail(new Error('Virtual report reader stopped'))
        desktop.toast((usb ? 'USB' : 'Switch') + ' reader unavailable. Using standard gamepad input.')
        desktop.present()
      })
      this.readers.set(id, reader)
      if (!await reader.started || failed || !this.mode || desktop.ending) return false
      if (usb) desktop.menu.usbProfile = { id, digest: this.usbDigest }
      else active.add(id)
      return true
    }))
    return started.every(Boolean)
  }

  failed() {
    const { desktop } = this
    if (desktop.ending) return
    clearInterval(this.repeat)
    desktop.menu.wireless?.sync()
    this.mode = null
    desktop.menu.usbProfile = null
    desktop.menu.switchInputs?.clear()
    this.hub.clear()
    this.sources?.close()
    for (const reader of this.readers.values()) reader.close()
    desktop.menu.controllersChanged(this.hub.describe(), null)
    if (desktop.smoke) return desktop.fail(new Error('Controller service stopped'))
    desktop.toast('Controller input stopped. Keyboard and mouse are still available.')
    desktop.present()
  }

  changed(kind, index) {
    const { desktop, hub } = this
    if (desktop.ending || desktop.menu.phase === 'shutdown') return
    desktop.menu.controllersChanged(hub.describe(), this.mode, kind === 'drop' ? index : undefined)
    desktop.compatibility?.device(kind, index)
    if (kind === 'add') desktop.menu.wireless?.connected()
    if (kind === 'add' || kind === 'drop') {
      if (index >= 0 && desktop.menu.layer?.key !== 'order') {
        const status = hub.players[index] ? ' connected' : ' disconnected'
        desktop.toast('Player ' + (index + 1) + status)
      } else if (index < 0 && kind === 'add') desktop.toast('All four seats are full. The next controller will join when a seat opens.')
    }
    desktop.present()
  }

  sync() {
    if (!this.mode) return
    const { menu, live, active, transitioning, ending, log, sheetOpen } = this.desktop
    const panel = log ? 'reader' : menu.phase === 'home' ? menu.inputContext || null : menu.phase
    this.hub.context({ active: active && !transitioning && !ending && !sheetOpen,
      playing: menu.phase === 'playing', count: live?.game.playerCount ?? 4,
      // The confirmation overlay retains the initiating listing and
      // connection. All other panel transitions invalidate the prompt.
      panel: panel === 'packagePad' ? 'listing' : panel, usingPad: menu.pad,
      allowHandoff: !log && controlsAvailable(this.desktop),
      haptics: menu.settings.haptics && !this.desktop.compatibility?.active, lights: menu.settings.lights })
    if (panel !== 'test' || !active || transitioning || sheetOpen) this.cancelHold()
  }

  hint(index, shown) {
    if (!this.overlay || index === null) return this.overlay?.hide()
    const hint = playerHint(index)
    this.overlay.show(hint).then(visible => {
      if (visible) shown()
    }).catch(() => {
      if (this.desktop.ending || !shown()) return
      this.desktop.toast(hint.text + '  ·  ' + hint.detail)
      this.desktop.present()
    })
  }

  frames(frames) {
    const { live, ending } = this.desktop
    if (ending) return
    if (live) live.game.input(frames).catch(error => live.game.failed(error))
    if (this.hub.panel === 'test') this.test(frames)
  }

  cancelHold() {
    clearTimeout(this.hold)
    this.hold = null
  }

  test(frames = this.hub.frames()) {
    const { desktop } = this
    const layer = desktop.menu.layer
    if (layer?.key !== 'test' || !desktop.active || desktop.ending || desktop.transitioning) return
    const index = layer.index
    const sample = frames[index]
    if (!sample) return this.cancelHold()
    const { buttons, axes, switchLayout } = sample
    const holding = buttons[switchLayout ? 0 : 1] > .5
    if (!holding) this.cancelHold()
    if (holding && !this.hold) {
      const token = this.hub.players[index]?.token
      this.hold = setTimeout(() => {
        this.hold = null
        if (layer === desktop.menu.layer && token === this.hub.players[index]?.token) {
          desktop.dispatch('back', true).catch(desktop.fail)
        }
      }, 1100)
    }
    desktop.contents.send('console:tester', { index, buttons, axes, holding })
  }

  reorder(from, to) {
    const { menu } = this.desktop
    if (menu.layer?.key !== 'order' || menu.phase !== 'home' || !this.hub.players[from]) return
    const moved = this.hub.move(from, to)
    const message = moved ? 'Player ' + (from + 1) + ' is now Player ' + (to + 1) + '.' :
      from === to ? 'This controller is already Player ' + (to + 1) + '.' : undefined
    menu.controllersChanged(this.hub.describe(), this.mode)
    menu.showOrder(to, message)
  }

  async action(key, index, token) {
    const { desktop, hub } = this
    const { menu } = desktop
    if (desktop.ending || !desktop.active || desktop.transitioning || hub.players[index]?.token !== token) return
    if (menu.recording && !['back', 'home', 'capture'].includes(key)) return
    const response = feedback(desktop, key)
    if (key !== 'capture') menu.pad = true
    if (key === 'order') {
      const log = desktop.log
      if (log) await log.reader?.handle('home')
      else if (menu.phase === 'playing') await desktop.home()
      // Closing a reader or suspending a game can yield to another
      // window or connection. Only the requesting pad can open its seat.
      if (!desktop.active || !controlsAvailable(desktop) || desktop.log ||
          menu.phase !== 'home' || hub.players[index]?.token !== token) return
      if (log) menu.dismissPanels()
      else menu.homeShelf()
      menu.show('controllers')
      menu.showOrder(index)
      desktop.present('select')
    } else if (key === 'details' && menu.layer?.key === 'order') {
      this.reorder(index, 0)
      desktop.present('select')
    } else {
      await desktop.dispatch(padCommand(menu, key, !!desktop.log), true, false, { index, token })
    }

    const cue = response?.()
    if (cue) hub.pulse(index, token, cue)
  }

  async close() {
    clearInterval(this.repeat)
    this.cancelHold()
    this.overlay?.close()
    this.hub.clear()
    this.sources?.close()
    const readers = Array.from(this.readers.values(), reader => reader.close())
    const results = await Promise.all([...readers, this.service?.close()])
    if (this.desktop.smoke && results.includes(false)) {
      const reason = results.at(-1) === false ? this.service.shutdownIssue : 'reader'
      // Report teardown separately even if an earlier check already failed.
      console.error('Controller shutdown check failed (' + reason + ')')
      return false
    }
    return true
  }
}

module.exports = { Controllers }
