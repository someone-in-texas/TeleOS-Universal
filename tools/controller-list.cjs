'use strict'
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { boundedLabel } = require('../src/packages/characters.cjs')
const { environment } = require('../src/input/service.cjs')
const { prepare } = require('./pads.cjs')
const { scratch } = require('./scratch.cjs')

function check(ok) {
  if (!ok) throw new Error('Invalid controller identity response')
}

function name(field) {
  if (field === '-') return
  check(/^(?:[0-9a-f]{2}){1,480}$/.test(field))
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.from(field, 'hex'))
  if (!boundedLabel(text, 120) || text !== text.trim() || /[\ufffe\uffff]/u.test(text)) return
  // A device label can contain an address or a path. Treat it as missing.
  if (/(?:^|\s)(?:\/\S|[a-z]:[\\/]|\\\\|~\/)|(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}/i.test(text)) return
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function lines(bytes, mode, version) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 128 * 1024)
  const raw = bytes.toString('latin1')
  check(!/[^\n\x20-\x7e]/.test(raw) && raw.endsWith('\n'))
  const rows = raw.slice(0, -1).split('\n')
  check(rows.shift() === 'controllers 1 ' + mode + ' ' + version)
  const end = /^end ([01]) ([01])$/.exec(rows.pop())
  check(end && rows.length <= 64)
  const pads = [], devices = []
  for (const row of rows) {
    const fields = row.split(' ')
    if (fields[0] === 'pad') {
      check(fields.length === 3 && !devices.length && pads.length < 32)
      const vendor = name(fields[1]), category = name(fields[2])
      const tags = []
      if (vendor) tags.push('<match vendor="' + vendor + '"/>')
      if (category) tags.push('<match category="' + category + '"/>')
      pads.push(tags.length ? tags : ['Incomplete controller identity'])
    } else {
      check(fields.length === 6 && fields[0] === 'hid' && devices.length < 32 && end[1] === '1')
      const [, vendor, product, bus, kind, label] = fields
      check(/^[0-9a-f]{4}$/.test(vendor) && /^[0-9a-f]{4}$/.test(product) &&
        ['usb', 'bluetooth', 'unknown'].includes(bus) && ['4', '5'].includes(kind))
      const value = name(label)
      const usage = kind === '5' ? 'gamepad' : 'joystick'
      if (!value || bus === 'unknown' || vendor === '0000' || product === '0000') {
        devices.push('Incomplete device identity')
      } else if (bus === 'bluetooth') {
        devices.push(value + ' · ' + vendor + ':' + product + ' · ' + usage +
          ' · Confirm Bluetooth or Bluetooth Low Energy before choosing a transport.')
      } else {
        devices.push('<device product="' + value + '" vendorID="0x' + vendor + '" productID="0x' + product +
          '" transport="USB" usage="' + usage + '"/>')
      }
    }
  }
  const result = ['SDL gamepads (' + pads.length + ')', ...pads.flat(), 'HID gamepads and joysticks (' + devices.length + ')',
    ...devices]
  if (end[1] === '0') result.push('HID listing unavailable.')
  if (end[2] === '1') result.push('Showing up to 32 entries per list.')
  return result
}

// Only the local operator can request the devices build from the CLI.
// The virtual check supplies its own verified helper and temporary home.
function identities({ binary, mode, version }) {
  check(['virtual', 'devices'].includes(mode))
  const cwd = path.dirname(binary)
  const child = spawnSync(binary, ['--' + mode + '-list'], {
    cwd, env: environment(cwd), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    timeout: 15000, maxBuffer: 128 * 1024, killSignal: 'SIGKILL'
  })
  check(!child.error && child.status === 0)
  return lines(child.stdout, mode, version)
}

if (require.main === module) {
  const [flag, id, ...extra] = process.argv.slice(2)
  if (flag !== '--list-controllers' || !/^[a-f0-9]{64}$/.test(id) || extra.length) {
    console.error('Usage: node tools/controller-list.cjs --list-controllers DEVICES_BUILD_ID')
    process.exitCode = 64
  } else {
    try {
      const folder = fs.mkdtempSync(path.join(scratch().temp, 'identities-'))
      try {
        console.log(identities(prepare('devices', id, folder)).join('\n'))
      } finally {
        fs.rmSync(folder, { recursive: true, maxRetries: 3, retryDelay: 100 })
      }
    } catch {
      console.error('Could not list controllers. Check the local devices build and system access.')
      process.exitCode = 1
    }
  }
}

module.exports = { identities, lines }
