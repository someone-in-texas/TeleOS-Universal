'use strict'
const { PowerReadings, Warnings, indicator, watchPower } = require('../host/power.cjs')
const { Notice, batteryHint } = require('./notice.cjs')
const { entry } = require('./protocol.cjs')
const { deadline } = require('../runtime/session.cjs')

// Executed only in a separate world on the host-owned Home document.
// Never pass raw battery data or OS power events into a cartridge.
async function status() {
  const battery = await navigator.getBattery?.()
  return battery && { charging: battery.charging, level: battery.level }
}

class Power {
  constructor(desktop, native) {
    this.desktop = desktop
    this.native = native
    this.readings = new PowerReadings()
    this.warnings = new Warnings()
    this.host = { kind: 'unknown' }
    this.notice = new Notice(desktop, 'power')
  }

  async start() {
    const { desktop } = this
    if (desktop.smoke) {
      // Keep actual readings out of screenshots and reports. An explicit
      // check can record whether this desktop returned an internal level.
      this.nativeStatus = 'off'
      if (this.native) this.nativeStatus = Number.isInteger((await this.native()).percent) ? 'available' : 'hidden'
      return
    }
    const { powerMonitor } = require('electron')
    this.watcher = watchPower(powerMonitor, this.native || (() => this.sample(powerMonitor)), value => {
      if (!desktop.ending) this.receive(value)
    }, desktop.fail)
    await this.watcher.initial
  }

  async sample(powerMonitor) {
    const { contents, ending } = this.desktop
    if (ending || contents.isDestroyed() || contents.getURL() !== entry) return { kind: 'unknown' }
    let reading, source
    try {
      const js = '(' + status.toString() + ')()'
      reading = await deadline(contents.executeJavaScriptInIsolatedWorld(1002, [{ code: js }]), 1500,
        'Battery unavailable')
    } catch { /* No browser provider. Keep the status indicator hidden. */ }
    if (this.desktop.ending || contents.isDestroyed() || contents.getURL() !== entry) return { kind: 'unknown' }
    try { source = powerMonitor.isOnBatteryPower() } catch { /* Unknown supply. */ }
    return this.readings.sample(reading, source)
  }

  receive(host) {
    const previous = this.host
    this.host = host
    if (host.kind !== previous.kind || host.percent !== previous.percent || host.charging !== previous.charging) {
      this.desktop.present()
    }
  }

  update() {
    const { desktop, notice, host, warnings } = this
    const active = !notice.closed && desktop.active && !desktop.ending &&
      !desktop.transitioning && desktop.menu.phase !== 'shutdown'
    notice.belowHeader = desktop.menu.phase === 'home' && !desktop.menu.layer && !desktop.log
    notice.place()
    const now = performance.now()
    const previous = warnings.current
    const next = warnings.update(active, host, desktop.controllers.hub.players, now)
    // Reader mode detaches Home while a game or log is visible. Move
    // the warning with it and keep the original dismissal time.
    if (next !== previous || (next && this.delivery?.home !== notice.usesHomeDocument)) {
      if (next !== previous) clearTimeout(this.dismiss)
      if (!next) notice.hide()
      else this.presentWarning(next).catch(desktop.fail)
    }
    return indicator(host)
  }

  async presentWarning(next) {
    const { desktop, notice, warnings } = this
    const delivery = this.delivery = { home: notice.usesHomeDocument }
    const hint = batteryHint(next, desktop.menu.mac)
    const appearance = notice.show({ ...hint, announce: next.until === undefined })
    const visible = await deadline(appearance, 4000, 'Battery warning delayed').catch(() => false)
    if (delivery !== this.delivery || notice.closed || desktop.ending || warnings.current !== next) return
    const first = warnings.shown(next, performance.now())
    if (!visible) {
      notice.hide()
      if (desktop.smoke) throw new Error('Battery warning inaccessible')
      desktop.toast(hint.text + '  ·  ' + hint.detail)
      desktop.present()
    }
    if (!first) return
    const expire = () => {
      if (desktop.ending || warnings.current !== next) return
      const left = next.until - performance.now()
      if (left > 0) this.dismiss = setTimeout(expire, Math.ceil(left))
      else this.update()
    }
    expire()
  }

  close() {
    this.watcher?.close()
    clearTimeout(this.dismiss)
    this.notice.close()
  }
}

module.exports = { Power }
