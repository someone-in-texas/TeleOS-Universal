'use strict'
const { HelperProcess } = require('./service.cjs')
const { compatible } = require('../updates/check.cjs')
const { version } = require('../../package.json')

function valid(value) {
  if (!value) throw new Error('Invalid USB controller selection or report')
}

function supportsUSB(profile) {
  return profile.driver === 'hid' && profile.device?.transport === 'USB' && profile.device.vendorID > 0 &&
    profile.device.productID > 0 && compatible(version, profile.minimum)
}

// The command line names one exact manifest, not a file or a device path.
// Match only a profile admitted at startup. Updating it needs a new choice.
function usbProfile(home, digest) {
  valid(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))
  const matches = home.profiles.filter(item => item.manifest === digest)
  valid(matches.length === 1 && supportsUSB(matches[0]))
  const mapping = home.inputProfiles.direct(matches[0].device)
  valid(mapping?.reader && mapping.id === matches[0].id)
  return mapping
}

function encode(profile) {
  const { device, reader } = profile
  valid(reader && supportsUSB(profile))
  const name = Buffer.from(device.product)
  valid(name.length && name.length <= 480)
  const fields = Buffer.alloc(8)
  fields.writeUInt16BE(device.vendorID)
  fields.writeUInt16BE(device.productID, 2)
  fields[4] = device.usage === 'gamepad' ? 5 : 4
  fields[5] = reader.id
  fields.writeUInt16BE(reader.bytes, 6)
  return fields.toString('hex') + name.toString('hex')
}

class USBProtocol {
  #active = new Map()
  #keys = new Set()
  #seen = 0
  #closed = false
  #sources
  #profile

  constructor(mode, version, profile, sources) {
    valid(mode === 'virtual' || mode === 'devices')
    this.#profile = profile
    this.#sources = sources
    this.virtual = mode === 'virtual'
    this.header = 'reports 1 ' + mode + ' ' + version
    this.configuration = 'usb ' + encode(profile) + '\n'
    this.line = ''
  }

  #accept(line, send) {
    if (this.header) {
      valid(this.header === line)
      this.header = null
      send({ kind: 'ready' })
      return
    }
    const [kind, id, data, extra] = line.split(' ')
    valid(extra === undefined && /^[1-9]\d{0,9}$/.test(id))
    const token = Number(id)
    const current = this.#active.get(token)
    if (kind === 'open') {
      valid(token > this.#seen && token < 0x7fffffff && this.#active.size < 16 && /^[1-9]\d?$/.test(data))
      const key = Number(data)
      valid(key <= 64 && !this.#keys.has(key))
      const source = this.#sources.open(this.#profile.device, key)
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
    valid(kind === 'input' && data?.length === reader.bytes * 2 && /^[a-f0-9]+$/.test(data))
    if (data === current.last) return
    valid(current.source.input(reader.id, Buffer.from(data, 'hex')))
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
class USBService {
  #process
  #profile
  #virtual

  constructor({ binary, mode, version }, mapping, sources, unavailable) {
    const stream = new USBProtocol(mode, version, mapping, sources)
    this.#process = new HelperProcess(binary, '--' + mode + '-reports', stream, () => {}, unavailable)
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

module.exports = { supportsUSB, usbProfile, USBProtocol, USBService }
