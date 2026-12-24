'use strict'

const buttons = Object.freeze(['south', 'east', 'west', 'north', 'leftShoulder', 'rightShoulder',
  'leftTrigger', 'rightTrigger', 'view', 'menu', 'leftStick', 'rightStick', 'up', 'down', 'left', 'right'])
const axes = Object.freeze(['leftX', 'leftY', 'rightX', 'rightY'])
const range = Object.freeze({
  u8: [0, 255, 'getUint8'], s8: [-128, 127, 'getInt8'],
  u16le: [0, 65535, 'getUint16'], s16le: [-32768, 32767, 'getInt16'],
  u16be: [0, 65535, 'getUint16'], s16be: [-32768, 32767, 'getInt16']
})

function valid(ok) {
  if (!ok) throw new RangeError('Invalid controller report or mapping')
}

function integer(n, min, max) {
  valid(Number.isInteger(n) && n >= min && n <= max)
  return n
}

function shape(field, allowed) {
  valid(!!field && typeof field === 'object' && !Array.isArray(field) &&
    Object.keys(field).every(key => allowed.includes(key)))
}

// Compare thresholds at the precision used by the Mac's PadState. Keep
// the adapter's original values in the game-facing frame.
const down = value => Math.fround(value) > .5

function stick(value) {
  valid(Number.isFinite(value))
  return Math.abs(Math.fround(value)) < Math.fround(.11) ? 0 : Math.max(-1, Math.min(1, value))
}

function hat(target, value) {
  target[12] = Number(value === 7 || value === 0 || value === 1)
  target[13] = Number(value >= 3 && value <= 5)
  target[14] = Number(value >= 5 && value <= 7)
  target[15] = Number(value >= 1 && value <= 3)
}

// Compile checked data into readers for one exact input shape. No field
// names become property paths, and no report definition can produce output.
function compileReport(report) {
  shape(report, ['id', 'bytes', 'fields'])
  const { id, bytes, fields } = report
  integer(id, 0, 255)
  integer(bytes, id ? 2 : 1, 512)
  valid(Array.isArray(fields) && fields.length && fields.length <= 22)
  const claimed = new Set()
  const masks = new Uint8Array(bytes)
  if (id) masks[0] = 255
  function claim(name) {
    valid(!claimed.has(name))
    claimed.add(name)
  }
  function use(index, mask = 255) {
    integer(index, 0, bytes - 1)
    valid(!(masks[index] & mask))
    masks[index] |= mask
  }
  const readers = Array.from(fields, field => {
    valid(!!field)
    const { name, byte, kind } = field
    const button = [...buttons, 'home', 'capture'].indexOf(name)
    if (kind !== 'hat') claim(name)
    switch (kind) {
      case 'button': {
        shape(field, ['kind', 'name', 'byte', 'bit'])
        valid(button >= 0)
        const bit = 1 << integer(field.bit, 0, 7)
        use(byte, bit)
        return (data, values) => { values[button] = Number(!!(data.getUint8(byte) & bit)) }
      }
      case 'trigger': {
        shape(field, ['kind', 'name', 'byte', 'min', 'max'])
        valid(button === 6 || button === 7)
        const { min = 0, max = 255 } = field
        integer(min, 0, 254)
        integer(max, min + 1, 255)
        use(byte)
        return (data, values) => {
          values[button] = Math.max(0, Math.min(1, (data.getUint8(byte) - min) / (max - min)))
        }
      }
      case 'hat': {
        shape(field, ['kind', 'byte', 'shift', 'first'])
        const { first = 0, shift = 0 } = field
        buttons.slice(12).forEach(claim)
        integer(first, 0, 1)
        use(byte, 15 << integer(shift, 0, 4))
        return (data, values) => hat(values, ((data.getUint8(byte) >> shift) & 15) - first)
      }
      case 'axis': {
        shape(field, ['kind', 'name', 'byte', 'format', 'min', 'max', 'center', 'invert'])
        const index = axes.indexOf(name)
        const { format, invert = false } = field
        valid(index >= 0 && typeof format === 'string' && Object.hasOwn(range, format) && typeof invert === 'boolean')
        const [lo, hi, sample] = range[format]
        const { min = lo, max = hi } = field
        integer(min, lo, hi - 2)
        integer(max, min + 2, hi)
        const { center = min + Math.floor((max - min + 1) / 2) } = field
        integer(center, min + 1, max - 1)
        use(byte)
        if (!format.endsWith('8')) use(byte + 1)
        const little = format.endsWith('le')
        return (data, _, sticks) => {
          const raw = data[sample](byte, little)
          const amount = (raw - center) / (raw < center ? center - min : max - center)
          sticks[index] = stick(invert ? -amount : amount)
        }
      }
      default: throw new RangeError('Unknown controller input')
    }
  })
  return Object.freeze({
    id, bytes, hasCapture: claimed.has('capture'),
    decode(reportID, input) {
      if (reportID !== id || !(input instanceof Uint8Array) || input.byteLength !== bytes ||
          (id && input[0] !== id)) return null
      const data = new DataView(input.buffer, input.byteOffset, bytes)
      const values = Array(18).fill(0), sticks = [0, 0, 0, 0]
      for (const read of readers) read(data, values, sticks)
      return { buttons: values.slice(0, 16), axes: sticks, home: !!values[16], capture: !!values[17] }
    }
  })
}

function mapping(buttonMap = {}, axisMap = {}) {
  const names = [...buttons, 'capture']
  shape(buttonMap, names)
  shape(axisMap, axes)
  const digital = names.map(key => {
    const name = Object.hasOwn(buttonMap, key) ? buttonMap[key] : key
    if (name === 'none') return null
    const index = names.indexOf(name)
    valid(index >= 0 && (index !== 16 || key === 'capture'))
    return index
  })
  const used = digital.filter(index => index !== null)
  valid(new Set(used).size === used.length)
  const sticks = axes.map(key => {
    const name = Object.hasOwn(axisMap, key) ? axisMap[key] : key
    valid(typeof name === 'string')
    const negative = name.startsWith('-')
    const index = axes.indexOf(negative ? name.slice(1) : name)
    valid(index >= 0)
    return { index, sign: negative ? -1 : 1 }
  })
  valid(new Set(sticks.map(item => item.index)).size === 4)
  return state => {
    valid(Array.isArray(state?.buttons) && state.buttons.length === 16 &&
      Array.isArray(state.axes) && state.axes.length === 4 &&
      typeof state.capture === 'boolean' && typeof state.home === 'boolean')
    const inputs = [...state.buttons, Number(state.capture)]
    valid(inputs.every(n => Number.isFinite(n) && n >= 0 && n <= 1))
    const values = digital.map(source => source === null ? 0 : inputs[source])
    return { home: state.home, capture: down(values[16]), buttons: values.slice(0, 16),
      axes: sticks.map(({ index, sign }) => stick(sign * state.axes[index])) }
  }
}

module.exports = { buttons, axes, down, stick, hat, compileReport, mapping }
