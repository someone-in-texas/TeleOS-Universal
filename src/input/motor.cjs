'use strict'
const { randomUUID } = require('node:crypto')

const handle = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const range = (value, high) => Number.isFinite(value) && value >= 0 && value <= high

function effectValid(value) {
  return value !== null && typeof value === 'object' && Object.keys(value).length === 4 &&
    range(value.duration, 5000) && range(value.startDelay, 5000) &&
    range(value.strongMagnitude, 1) && range(value.weakMagnitude, 1)
}

function rumbleRequest(body) {
  if (typeof body !== 'string' || body.length > 1024 || Buffer.byteLength(body) > 1024) return
  let request
  try { request = JSON.parse(body) } catch { return }
  if (!request || Object.keys(request).length !== 3 || !Number.isInteger(request.index) ||
      !range(request.index, 3) || typeof request.id !== 'string' || !handle.test(request.id) ||
      !effectValid(request.effect)) return
  return request
}

function menuEffect(cue, pro = false) {
  const [ms, low, high] = {
    tick: [13, 0, .055], cover: [18, .045, .035], select: [24, .08, .045], back: [21, .055, 0]
  }[cue]
  return { duration: pro ? Math.round(ms * .75) : ms, startDelay: 0,
    strongMagnitude: low * (pro ? .4 : 1), weakMagnitude: high * (pro ? .4 : 1) }
}

// Only the process that owns this connection can supply this function.
// A controller using SDL's ordinary rumble has no calibrated step table.
class Motor {
  constructor(output) {
    this.output = output
    this.device = Object.freeze({ profile: 'system', id: randomUUID() })
  }

  stop(complete = false) {
    const active = this.active
    if (!active) return
    this.active = null
    clearTimeout(active.timer)
    if (active.sent) this.output(0, 0, 0).catch(() => {})
    active.resolve(complete)
  }

  play(effect) {
    if (!effectValid(effect)) return Promise.resolve(false)
    this.stop()
    const { duration, startDelay, strongMagnitude, weakMagnitude } = effect
    if (!duration || !(strongMagnitude || weakMagnitude)) return Promise.resolve(true)
    return new Promise(resolve => {
      const active = this.active = { resolve, sent: false }
      const start = async () => {
        if (this.active !== active) return
        active.sent = true
        const ms = Math.max(1, Math.round(duration))
        try {
          const ok = await this.output(Math.round(65535 * strongMagnitude), Math.round(65535 * weakMagnitude), ms)
          if (this.active !== active) return
          if (!ok) return this.stop()
          active.timer = setTimeout(() => {
            if (this.active === active) this.stop(true)
          }, ms)
        } catch {
          if (this.active === active) this.stop()
        }
      }
      if (startDelay) active.timer = setTimeout(start, startDelay)
      else start()
    })
  }
}

module.exports = { Motor, handle, effectValid, rumbleRequest, menuEffect }
