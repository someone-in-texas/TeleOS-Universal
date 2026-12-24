'use strict'
const path = require('node:path')
const { app } = require('electron')
const { prepare } = require('../../tools/pads.cjs')
const { ControllerHub } = require('../input/hub.cjs')
const { PadService } = require('../input/service.cjs')
const { USBService, usbProfile } = require('../input/usb.cjs')
const { InputSources } = require('../input/sources.cjs')
const { Notice } = require('./notice.cjs')

function position({ menu, gallery }) {
  const { layer } = menu
  return JSON.stringify([menu.focus, menu.order, menu.settings.music, layer?.key, layer?.focus,
    layer?.cursor, layer?.shelf, layer?.wishlist, layer?.source, gallery.cursor, gallery.effect, gallery.mode])
}

class Controllers {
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
      hint: index => this.hint(index)
    })
  }

  async open() {
    const { desktop } = this
    const flag = desktop.smoke ? '--virtual-controllers=' : '--controllers='
    const value = process.argv.find(arg => arg.startsWith(flag))
    if (!value) return
    this.mode = desktop.smoke ? 'virtual' : 'devices'
    const config = prepare(this.mode, value.slice(flag.length), app.getPath('temp'),
      path.resolve(desktop.root, '../../..'))
    this.config = config
    this.overlay = new Notice(desktop.window, desktop.contents.session, desktop.smoke, 'player')
    config.profiles = desktop.menu.home.inputProfiles
    const selection = process.argv.find(arg => arg.startsWith('--usb-profile='))
    if (selection) {
      if (desktop.smoke) throw new Error('Hardware input disabled during checks')
      try { this.selectUSB(selection.slice('--usb-profile='.length)) } catch {
        this.mode = null
        desktop.toast('USB profile unavailable. Check the installed mapping and restart.')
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
        if (desktop.smoke) this.lastOutput = event
      } else if (this.sources) this.sources.system(event)
      else this.hub.event(event)
    }, () => this.failed())
    if (!await this.service.started) return
    if (this.sources) await this.openUSB()
    if (!this.mode) return
    this.changed('ready')
    this.repeat = setInterval(() => {
      this.sources?.tick()
      this.hub.tick()
    }, 16)
  }

  selectUSB(digest) {
    if (this.sources || this.hub.devices.size ||
        this.config.mode !== (this.desktop.smoke ? 'virtual' : 'devices')) throw new Error('Invalid USB mode')
    const home = this.desktop.menu.home
    this.mapping = usbProfile(home, digest)
    this.selection = { id: this.mapping.id, digest }
    this.sources = new InputSources(home.inputProfiles, event => this.hub.event(event), undefined, this.mapping)
  }

  async openUSB() {
    if (!this.sources || this.reports || !this.mode) throw new Error('Invalid USB request')
    this.reports = new USBService(this.config, this.mapping, this.sources, () => {
      this.desktop.menu.usbProfile = null
      if (this.desktop.ending) return
      if (this.desktop.smoke) return this.desktop.fail(new Error('Virtual USB reader stopped'))
      this.desktop.toast('USB reader unavailable. Using standard gamepad input.')
      this.desktop.present()
    })
    if (!await this.reports.started || !this.mode) return false
    this.desktop.menu.usbProfile = this.selection
    return true
  }

  failed() {
    const { desktop } = this
    if (desktop.ending) return
    clearInterval(this.repeat)
    this.mode = null
    desktop.menu.usbProfile = null
    this.hub.clear()
    this.sources?.close()
    this.reports?.close()
    desktop.menu.controllersChanged(this.hub.describe(), null)
    if (desktop.smoke) return desktop.fail(new Error('Controller service stopped'))
    desktop.toast('Controller input stopped. Keyboard and mouse are still available.')
    desktop.present()
  }

  changed(kind, index) {
    const { desktop, hub } = this
    if (desktop.ending || desktop.menu.phase === 'shutdown') return
    desktop.menu.controllersChanged(hub.describe(), this.mode, kind === 'drop' ? index : undefined)
    if (kind === 'add' || kind === 'drop') {
      if (index >= 0) {
        const status = hub.players[index] ? ' connected' : ' disconnected'
        desktop.toast('Player ' + (index + 1) + status)
      } else if (kind === 'add') desktop.toast('All four seats are full. The next controller will join when a seat opens.')
    }
    desktop.present()
  }

  sync() {
    if (!this.mode) return
    const { menu, live, active, transitioning, ending, log, sheetOpen } = this.desktop
    const panel = log ? 'reader' : menu.phase === 'home' ? menu.layer?.key || null : menu.phase
    this.hub.context({ active: active && !transitioning && !ending && !sheetOpen,
      playing: menu.phase === 'playing', count: live?.game.playerCount ?? 4,
      panel, usingPad: menu.pad, haptics: menu.settings.haptics })
    if (panel !== 'test' || !active || transitioning || sheetOpen) this.cancelHold()
  }

  hint(index) {
    if (!this.overlay || index === null) return this.overlay?.hide()
    const text = 'Player ' + (index + 1) + '  ·  Press Home to change order'
    this.overlay.show(text, true, false).catch(() => {
      if (!this.desktop.ending) this.desktop.toast(text)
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
      from === to ? 'Already Player ' + (to + 1) + '.' : undefined
    menu.controllersChanged(this.hub.describe(), this.mode)
    menu.showOrder(to, message)
  }

  async action(key, index, token) {
    const { desktop, hub } = this
    const { menu } = desktop
    if (desktop.ending || !desktop.active || desktop.transitioning || hub.players[index]?.token !== token) return
    if (menu.recording && !['back', 'home'].includes(key)) return
    const feedback = !desktop.log && menu.phase === 'home' && menu.layer?.key !== 'test'
    const before = position(desktop)
    if (key !== 'capture') menu.pad = true
    if (key === 'order') {
      if (menu.phase === 'playing') await desktop.home()
      if (menu.phase !== 'home' || hub.players[index]?.token !== token || desktop.log) return
      menu.shelf()
      menu.show('controllers')
      menu.showOrder(index)
      desktop.present('select')
    } else if (key === 'details' && menu.layer?.key === 'order') {
      this.reorder(index, 0)
      desktop.present('select')
    } else {
      if ((key === 'next' || key === 'previous') && !['gallery', 'stats'].includes(menu.layer?.key)) {
        key = key === 'next' ? 'right' : 'left'
      }
      await desktop.dispatch(key, true)
    }

    if (!feedback || desktop.log || menu.phase !== 'home' || desktop.transitioning) return
    const moved = position(desktop) !== before
    if (['left', 'right', 'up', 'down', 'next', 'previous'].includes(key)) {
      const cover = !menu.layer && menu.cards.includes(menu.focus) ||
        ['shop', 'gallery'].includes(menu.layer?.key)
      if (moved) hub.pulse(index, token, cover ? 'cover' : 'tick')
    } else if (key === 'back' && moved) hub.pulse(index, token, 'back')
    else if (key === 'select' || key === 'details') hub.pulse(index, token, 'select')
  }

  async close() {
    clearInterval(this.repeat)
    this.cancelHold()
    this.overlay?.close()
    this.hub.clear()
    this.sources?.close()
    const results = await Promise.all([this.reports?.close(), this.service?.close()])
    if (results.includes(false) && this.desktop.smoke) {
      throw new Error('Controller service did not shut down cleanly')
    }
  }
}

module.exports = { Controllers }
