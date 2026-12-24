'use strict'
const { handle, ownsProMotor } = require('./motor.cjs')
const { switchProfile } = require('./switch.cjs')
const { stick } = require('./reports.cjs')

const quiet = Object.freeze({ buttons: Object.freeze(Array(16).fill(0)), axes: Object.freeze([0, 0, 0, 0]) })

// Translate a trusted adapter's snapshot into the small game-facing record.
// Never forward a hardware key, raw report, reserved button or device path.
function vector(values, length, low) {
  if (!Array.isArray(values) || values.length !== length) throw new RangeError('Invalid control count')
  const numbers = Array.from(values, value => {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite controller value')
    return low < 0 ? stick(value) : Math.min(1, Math.max(0, value))
  })
  return Object.freeze(numbers)
}

function frame(index, device) {
  if (device === null) return null
  if (!Number.isInteger(index) || index < 0 || index > 3 || !device ||
    typeof device.id !== 'string' || !device.id.trim() || device.id.length > 160 ||
    /[\\/\x00-\x1f\x7f]/.test(device.id)) throw new TypeError('Invalid controller or seat')
  const profile = switchProfile(device.wireless)
  const result = { index, id: device.id, buttons: vector(device.buttons, 16, 0),
    axes: vector(device.axes, 4, -1), switchLayout: device.switchLayout === true,
    verifiedHoripad: profile?.driver === 'horipad' && profile.gamepadID === device.id }
  const output = device.rumble
  const permitted = profile ? profile.gamepadID === device.id && ownsProMotor(output, device.wireless) :
    output?.profile === 'system'
  if (permitted && typeof output.id === 'string' && handle.test(output.id)) {
    result.rumble = Object.freeze({ id: output.id, profile: output.profile })
  }
  return Object.freeze(result)
}

function centered(value) {
  return !value.home && !value.capture && value.buttons.every(n => Math.fround(n) <= Math.fround(.3)) &&
    value.axes.every(n => Math.abs(Math.fround(n)) <= Math.fround(.35))
}

function equal(left, right) {
  return left === right || (left && right && left.id === right.id &&
    left.rumble?.id === right.rumble?.id && left.switchLayout === right.switchLayout &&
    left.verifiedHoripad === right.verifiedHoripad &&
    left.axes.every((n, i) => n === right.axes[i]) && left.buttons.every((n, i) => n === right.buttons[i]))
}

class GameInputs {
  constructor(count) {
    this.count = count
    this.latest = Array(4).fill(null)
    this.sent = Array(4).fill(null)
    this.blocked = Array(4).fill(true)
  }

  reset(count) {
    this.count = count
    this.sent.fill(null)
    this.blocked.fill(true)
  }

  limit(count) {
    for (let i = count; i < 4; i++) {
      this.blocked[i] = true
      this.sent[i] = null
    }
    this.count = count
  }

  update(values) {
    if (!Array.isArray(values) || values.length !== 4) throw new RangeError('Expected four player slots')
    const next = Array.from(values, (device, i) => frame(i, device))
    for (let i = 0; i < 4; i++) {
      if (!next[i] || next[i].id !== this.latest[i]?.id ||
          next[i].rumble?.id !== this.latest[i]?.rumble?.id) this.blocked[i] = true
    }
    this.latest = next
  }

  visible() {
    return this.latest.map((value, i) => {
      if (i >= this.count || !value) return null
      if (this.blocked[i] && !centered(value)) {
        return Object.freeze({ ...value, ...quiet })
      }
      this.blocked[i] = false
      return value
    })
  }

  changes() {
    const next = this.visible()
    const changed = [0, 1, 2, 3].filter(i => !equal(next[i], this.sent[i]))
    if (!changed.length) return null
    const retained = this.sent.some((item, i) => item && !changed.includes(i))
    this.sent = next
    const [i] = changed
    if (changed.length > 1 && retained) return ['partial', changed.map(i => [i, next[i]])]
    return changed.length === 1 ? ['inputAt', i, next[i]] : ['input', next]
  }

  resume() {
    this.blocked.fill(true)
    this.sent = this.visible()
    return this.sent
  }
}

module.exports = { frame, centered, GameInputs }
