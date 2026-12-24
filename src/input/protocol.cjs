'use strict'
const { stick } = require('./reports.cjs')

// Protocol 2 uses the first sixteen SDL 3 gamepad buttons, then the
// two analog triggers. Only button positions cross the host boundary.
const positions = [0, 1, 2, 3, 9, 10, null, null, 4, 6, 7, 8, 11, 12, 13, 14]
const max = 0x7fffffff
function integer(n, low, high) {
  if (!Number.isInteger(n) || n < low || n > high) throw new RangeError('Invalid controller field')
  return n
}

function rawFrame(mask, axes) {
  integer(mask, 0, 65535)
  if (axes.length !== 6) throw new TypeError('Expected six axes')
  const buttons = positions.map(bit => bit !== null && (mask & (1 << bit)) ? 1 : 0)
  for (let i = 0; i < 2; i++) buttons[6 + i] = integer(axes[4 + i], 0, 32767) / 32767
  const sticks = axes.slice(0, 4).map(n => {
    const value = integer(n, -32768, 32767) / (n < 0 ? 32768 : 32767)
    return stick(value)
  })
  return { axes: sticks, buttons, home: !!(mask & 32), capture: !!(mask & 32768) }
}

function parse(line, virtual, aliases) {
  const [kind, ...fields] = line.split(' ')
  const values = fields.map(field => {
    if (!/^(?:0|-?[1-9]\d{0,9})$/.test(field)) throw new Error('Invalid controller number')
    return Number(field)
  })
  const [a, b, c, d] = values
  if (kind === 'motor' && virtual && values.length === 3) return {
    kind, key: integer(a, 1, 16), low: integer(b, 0, 65535), high: integer(c, 0, 65535)
  }
  const token = integer(a, 1, max)
  switch (kind) {
    case 'add':
      if (values.length === 5) {
        const match = integer(values[4], 0, aliases.length)
        return { kind, token, key: integer(b, 0, 64), switchLayout: !!integer(c, 0, 1),
          rumble: !!integer(d, 0, 1), ...(match ? aliases[match - 1] : {}) }
      }
      break
    case 'state':
      if (values.length === 8) return { kind, token, frame: rawFrame(b, values.slice(2)) }
      break
    case 'power':
      if (values.length === 3) return { kind, token, status: integer(b, 0, 4), percent: integer(c, -1, 100) }
      break
    case 'drop':
      if (values.length === 1) return { kind, token }
      break
    case 'ack':
      if (values.length === 3) return { kind, token, serial: integer(b, 1, max), ok: !!integer(c, 0, 1) }
  }
  throw new Error('Invalid controller record')
}

class Protocol {
  constructor(mode, version, profiles) {
    const rules = profiles?.rules() ?? []
    const entries = profiles?.entries ?? []
    if (rules.length > 256) throw new Error('The SDL helper supports up to 256 controller aliases')
    // Freeze the ordinal assignment for this process, including reconnects.
    // An OS alias may supply a layout or input mapping, never a direct HID
    // identity, reader or any additional output capabilities.
    this.aliases = rules.map(({ index, value }) => {
      const { id, driver, name, switchLayout, map } = entries[index]
      const safe = value.length <= 160 && !/[/\\]/.test(value)
      const gamepadID = driver === 'gamecontroller' || !safe ? name : value
      const profile = Object.freeze({ switchLayout, map, gamepadID })
      return Object.freeze(driver === 'gamecontroller' ? { profile } : { profile, fallback: id })
    })
    this.configuration = rules.map(({ kind, value }) => {
      const hex = Buffer.from(value, 'utf8').toString('hex')
      if (!hex.length || hex.length > 960) throw new Error('Invalid SDL controller alias')
      return (kind === 'vendor' ? 'v ' : 'c ') + hex + '\n'
    }).join('') + 'begin\n'
    this.header = 'ready 2 ' + mode + ' ' + version + ' ' + rules.length
    this.virtual = mode === 'virtual'
    this.seen = 0
    this.current = new Set()
    this.line = ''
  }

  accept(line) {
    if (this.header) {
      if (line !== this.header) throw new Error('Wrong controller helper version or mode')
      this.header = null
      return { kind: 'ready' }
    }
    const event = parse(line, this.virtual, this.aliases)
    const { token, kind } = event
    if (kind === 'add') {
      if (token <= this.seen || this.current.size >= 16) throw new Error('Invalid controller connection')
      this.current.add(token)
      this.seen = token
    } else if (kind !== 'motor' && kind !== 'ack') {
      if (!this.current.has(token)) throw new Error('Unknown controller connection')
      if (kind === 'drop') this.current.delete(token)
    }
    return event
  }

  read(data, send) {
    for (const byte of data) {
      if (byte === 10) {
        const event = this.accept(this.line)
        this.line = ''
        send(event)
      } else {
        if (byte < 32 || byte > 126 || this.line.length === 127) throw new Error('Invalid controller stream')
        this.line += String.fromCharCode(byte)
      }
    }
  }
}

function vibration(token, serial, low, high, duration) {
  if (duration === 0 && (low || high)) throw new RangeError('Invalid stop')
  return ['rumble', integer(token, 1, max), integer(serial, 1, max), integer(low, 0, 65535),
    integer(high, 0, 65535), integer(duration, 0, 5000)].join(' ') + '\n'
}

function simulate(command, key, data = {}) {
  integer(key, 1, 16)
  if (command === 'detach') return 'detach ' + key + '\n'
  if (command === 'attach') return 'attach ' + key + ' ' + (data.switchLayout === true ? 1 : 0) + '\n'
  if (command !== 'set') throw new TypeError('Unknown virtual event')
  const { mask = 0, axes = [0, 0, 0, 0, -32768, -32768] } = data
  if (!Array.isArray(axes) || axes.length !== 6) throw new RangeError('Expected six raw axis values')
  return ['set', key, integer(mask, 0, 65535), ...Array.from(axes, x => integer(x, -32768, 32767))].join(' ') + '\n'
}

module.exports = { Protocol, rawFrame, simulate, vibration }
