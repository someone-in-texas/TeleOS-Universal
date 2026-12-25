'use strict'
const { HelperProcess } = require('./service.cjs')
const { supportsUSB } = require('./usb.cjs')

function valid(value) {
  if (!value) throw new Error('Invalid controller input stream')
}

function wireless(profile) {
  return profile.bundled && (profile.driver === 'switch-pro' || profile.driver === 'horipad')
}

function encode(profile) {
  const { device, reader } = profile
  const bluetooth = wireless(profile)
  valid(bluetooth || (reader && supportsUSB(profile)))
  const name = Buffer.from(device.product)
  valid(name.length && name.length <= 480)
  const fields = Buffer.alloc(8)
  fields.writeUInt16BE(device.vendorID)
  fields.writeUInt16BE(device.productID, 2)
  fields[4] = device.usage === 'gamepad' ? 5 : 4
  fields[5] = bluetooth ? 0x30 : reader.id
  fields.writeUInt16BE(bluetooth ? 49 : reader.bytes, 6)
  return (bluetooth ? 'bt:' : '') + fields.toString('hex') + name.toString('hex')
}

// A Bluetooth reader emits only the simple or full controls, with the
// full report's timer and unused tail zeroed by the native process.
function controls(data) {
  return /^3f[a-f0-9]{22}$/.test(data) || /^3000[a-f0-9]{20}0{74}$/.test(data)
}

class ReportProtocol {
  #active = new Map()
  #keys = new Set()
  #seen = 0
  #closed = false
  #sources
  #profile

  constructor(mode, version, profile, sources) {
    valid(mode === 'virtual' || mode === 'devices')
    valid(sources.accepts(profile))
    this.#profile = profile
    this.#sources = sources
    this.virtual = mode === 'virtual'
    const bluetooth = wireless(profile)
    this.flag = '--' + mode + (bluetooth ? '-switch' : '-reports')
    this.header = (bluetooth ? profile.driver : 'reports') + ' 1 ' + mode + ' ' + version
    this.configuration = (bluetooth ? profile.driver : 'usb ' + encode(profile)) + '\n'
    this.line = ''
  }

  #accept(line, send) {
    if (this.header) {
      valid(this.header === line)
      this.header = null
      send({ kind: 'ready' })
      return
    }
    const [kind, id, data, layout, extra] = line.split(' ')
    valid(extra === undefined && /^[1-9]\d{0,9}$/.test(id))
    const bluetooth = wireless(this.#profile)
    if (kind === 'open' && bluetooth) valid(/^[a-f0-9]{340}$/.test(layout))
    else valid(layout === undefined)
    const token = Number(id)
    const current = this.#active.get(token)
    if (kind === 'open') {
      valid(token > this.#seen && token < 0x7fffffff && this.#active.size < 16 && /^[1-9]\d?$/.test(data))
      const key = Number(data)
      valid(key <= 64 && !this.#keys.has(key))
      const source = bluetooth ? this.#sources.listen(this.#profile, Buffer.from(layout, 'hex'), key) :
        this.#sources.open(this.#profile.device, key)
      valid(source)
      this.#seen = token
      this.#keys.add(key)
      this.#active.set(token, { key, source })
      return
    }
    valid(current)
    if (kind === 'close') {
      valid(data === undefined)
      this.#active.delete(token)
      this.#keys.delete(current.key)
      current.source.close()
      return
    }
    const reader = this.#profile.reader
    valid(kind === 'input' && (bluetooth ? controls(data) :
      data?.length === reader.bytes * 2 && /^[a-f0-9]+$/.test(data)))
    if (data === current.last) return
    const bytes = Buffer.from(data, 'hex')
    valid(bluetooth ? current.source.input(bytes) : current.source.input(reader.id, bytes))
    current.last = data
  }

  read(bytes, send) {
    valid(!this.#closed)
    for (const byte of bytes) {
      if (byte === 10) {
        const line = this.line
        this.line = ''
        this.#accept(line, send)
      } else {
        valid(byte >= 32 && byte <= 126 && this.line.length < 1041)
        this.line += String.fromCharCode(byte)
      }
    }
  }

  close() {
    this.#closed = true
    for (const { source } of this.#active.values()) source.close()
    this.#active.clear()
    this.#keys.clear()
    this.line = ''
  }
}

// The real reader accepts only its initial configuration. Never forward
// arbitrary commands, raw reports or adapter identifiers to a renderer.
class ReportService {
  #process
  #profile
  #virtual

  constructor({ binary, mode, version }, mapping, sources, unavailable) {
    const stream = new ReportProtocol(mode, version, mapping, sources)
    this.#process = new HelperProcess(binary, stream.flag, stream, () => {}, unavailable)
    this.#profile = mapping
    this.#virtual = stream.virtual
    this.started = this.#process.started
  }

  simulate(action, key, bytes) {
    valid(this.#virtual && Number.isInteger(key) && key >= 1 && key <= 16)
    const slot = String.fromCharCode(96 + key)
    if (action === 'close') return valid(this.#process.write('-' + slot + '\n'))
    valid(action === 'open' || action === 'input')
    valid(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= (action === 'open' ? 4096 : 513))
    const prefix = action === 'open' ? '+' + slot + ' ' + encode(this.#profile) : '=' + slot
    valid(this.#process.write(prefix + ' ' + bytes.toString('hex') + '\n'))
  }

  close() { return this.#process.close() }
}

module.exports = { ReportProtocol, ReportService }
