'use strict'
const { randomUUID } = require('node:crypto')
const { fits } = require('../packages/characters.cjs')

const effects = ['Original', 'Sepia', 'B&W', 'Wireframe', 'Neon Glow', 'Pixel', 'Twilight', 'Halftone', 'Instant']
const orders = ['Newest first', 'Oldest first', 'Game', 'Time of day', 'Last saved', 'Filter']
const marker = 'TeleOS Photo 1\n'
const maxFile = 220000000
const maxText = 16384
const uuid = () => randomUUID().toUpperCase()
const isID = value => typeof value === 'string' && /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i.test(value)
const bounded = (n, low, high) => Number.isInteger(n) && n >= low && n <= high
const date = n => Number.isFinite(n) && n >= 0 && n <= 253402300799000
const string = (s, max) => fits(s, max) && !s.includes('\0')

function check(valid) {
  if (!valid) throw new Error('Invalid TeleOS screenshot')
}

function dimensions(width, height) {
  check(bounded(width, 1, 16384) && bounded(height, 1, 16384) && width * height <= 48000000)
}

function validate(meta) {
  check(meta?.schema === 1 && isID(meta.id) && string(meta.consoleVersion, 128) &&
    date(meta.capturedAt) && date(meta.savedAt) && bounded(meta.offset, -64800, 64800) &&
    effects.includes(meta.effect))
  dimensions(meta.width, meta.height)
  const origin = meta.origin
  check(string(origin?.title, 128) && origin.title && string(origin.screen, 80) &&
    (origin.version == null || string(origin.version, 128)))
  if (origin.source === 'Game') check(string(origin.gameID, 120) && origin.gameID)
  else check(origin.source === 'TeleOS' && origin.gameID == null && origin.title === 'TeleOS' && origin.screen)
  for (const key of ['parentID', 'originalID']) {
    if (meta.effect === 'Original') check(meta[key] == null)
    else check(isID(meta[key]) && meta[key].toUpperCase() !== meta.id.toUpperCase())
  }
  return meta
}

function original(origin, consoleVersion, width, height, at = Date.now(), offset = -new Date(at).getTimezoneOffset() * 60) {
  return validate({ schema: 1, id: uuid(), origin, consoleVersion, capturedAt: at, savedAt: at,
    offset: offset || 0, width, height, effect: 'Original' })
}

function copy(meta, effect, savedAt = Date.now()) {
  validate(meta)
  return validate({ ...meta, id: uuid(), effect, savedAt, originalID: meta.originalID || meta.id, parentID: meta.id })
}

const label = origin => origin.source === 'Game' ? origin.title : 'TeleOS  ·  ' + origin.screen

function timestamp({ capturedAt, offset }) {
  const date = new Date(capturedAt + offset * 1000).toISOString()
  if (offset === 0) return date
  const minutes = Math.floor(Math.abs(offset) / 60)
  const pair = n => String(n).padStart(2, '0')
  return date.slice(0, -1) + (offset < 0 ? '-' : '+') + pair(Math.floor(minutes / 60)) + ':' + pair(minutes % 60)
}

function ordered(photos, order) {
  const clock = p => (p.capturedAt + p.offset * 1000) % 86400000
  const stringCompare = (a, b) => a === b ? 0 : a < b ? -1 : 1
  return [...photos].sort((a, b) => {
    let result = 0
    switch (order) {
      case 'Game': result = a.origin.title.localeCompare(b.origin.title, undefined, { numeric: true }) ||
        stringCompare(a.origin.gameID || '', b.origin.gameID || ''); break
      case 'Time of day': result = clock(a) - clock(b); break
      case 'Last saved': result = b.savedAt - a.savedAt; break
      case 'Filter': result = stringCompare(a.effect, b.effect); break
    }
    const sign = order === 'Oldest first' ? -1 : 1
    return result || sign * (b.capturedAt - a.capturedAt || b.savedAt - a.savedAt) || stringCompare(a.id, b.id)
  })
}

module.exports = { effects, orders, maxFile, maxText, marker, isID, check, validate, dimensions,
  original, copy, timestamp, label, ordered }
