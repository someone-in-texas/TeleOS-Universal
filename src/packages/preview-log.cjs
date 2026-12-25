'use strict'
const { boundedLabel } = require('./characters.cjs')
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const limit = 4000
const hidden = new Set(['head', 'script', 'style', 'template', 'object', 'iframe', 'svg', 'canvas', 'noscript'])
const entities = new Map([['quot', '"'], ['apos', "'"], ['amp', '&'], ['lt', '<'], ['gt', '>'], ['nbsp', ' '],
  ['hellip', '…'], ['rsquo', '’'], ['lsquo', '‘'], ['mdash', '—'], ['ndash', '–']])

function words(text) {
  return text.replace(/&([a-z]{2,10}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});/g, (whole, name) => {
    if (!name.startsWith('#')) return entities.get(name) ?? whole
    const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
  }).replace(/\p{White_Space}/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/ +/g, ' ').trim()
}

// Read an optional static excerpt. No DOM, external resources or retained
// HTML. Drop incomplete or unsupported markup instead of guessing at it.
function previewLog(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 131072) return
  let html
  try { html = new TextDecoder('utf8', { fatal: true }).decode(bytes) } catch { return }
  html = html.replace(/<!doctype html>/gi, '')
  if (/\0|<\?|<!\s*(doctype|entity)/i.test(html)) return
  const skip = [], result = []
  const name = /<(\/?)([a-z][a-z0-9:-]*)\b/iy
  let pos = 0, left = limit
  while (pos < html.length && left > 0) {
    if (html[pos] !== '<') {
      const next = html.indexOf('<', pos)
      const end = next === -1 ? html.length : next
      if (!skip.length) {
        const text = words(html.slice(pos, end))
        if (text) {
          // Swift counts visible characters after removing formatting controls.
          // Reserve one space between chunks and keep the final cluster intact.
          let length = 0
          for (const { segment } of characters.segment(text)) {
            length += segment.length
            if (--left === 0) break
          }
          result.push(text.slice(0, length).trimEnd())
          left--
        }
      }
      pos = end
      continue
    }
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4)
      if (end < 0) return
      pos = end + 3
      continue
    }
    name.lastIndex = pos
    const tag = name.exec(html)
    if (!tag) return
    const key = tag[2].toLowerCase()
    pos = name.lastIndex
    let quote
    while (pos < html.length) {
      const char = html[pos]
      if (quote) {
        if (quote === char) quote = undefined
      } else if (char === '"' || char === "'") quote = char
      else if (char === '>') break
      else if (char === '<') return
      pos++
    }
    if (pos >= html.length) return
    const empty = html[pos - 1] === '/'
    pos++
    if (!hidden.has(key)) continue
    if (tag[1]) {
      if (skip.pop() !== key) return
    } else if (key === 'script' || key === 'style') {
      const close = new RegExp('</' + key + '\\s*>', 'ig')
      close.lastIndex = pos
      if (!close.exec(html)) return
      pos = close.lastIndex
    } else if (!empty && skip.push(key) > 48) return
  }
  if (!skip.length && result.length) {
    const excerpt = result.join(' ')
    if (boundedLabel(excerpt, limit)) return excerpt
  }
}

module.exports = { previewLog }
