'use strict'
const { check, plain, single } = require('./xml.cjs')

// Local files have literal names. Only the runtime turns one into a URL.
// Keep escapes for separators, dots, URL delimiters, control bytes and
// another percent sign out of file selection even if a caller decodes twice.
function unambiguousName(value) {
  return !/%(?:[01][0-9a-f]|23|25|2e|2f|3a|3f|5c|7f)/i.test(value)
}

function localAssetPath(value) {
  check(typeof value === 'string' && value && Buffer.byteLength(value) <= 1024 && unambiguousName(value) &&
    !/[\\:?#\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))
  const parts = value.split('/')
  check(parts.length <= 64 && parts.every(p =>
    p && !/^[.~]/.test(p) && p.trim() === p && Buffer.byteLength(p) <= 255), 'Invalid media path')
  return value
}

// The shop reader has stricter spelling rules, including for game pages.
function mediaPath(value) {
  check(!localAssetPath(value).includes('%'))
  return value
}

function imagePath(value) {
  check(/\.(png|jpe?g|webp)$/i.test(mediaPath(value)), 'Unsupported image type')
  return value
}

function text(raw, max = 160) {
  check(raw && Buffer.byteLength(raw) <= max * 4 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw))
  return plain(raw.trim(), max)
}

// Validate references without opening them. Importing a controller never
// requires reading a companion image or looking up its repository.
function packageListing(root) {
  const node = single(root, 'shopListing')
  if (!node) return
  check(!node.comments && !Object.keys(node.attrs).length && node.children.length &&
    !/[^ \t\r\n]/.test(node.text), 'Invalid shop listing')
  const keys = new Map([['icon', ['src']], ['screenshot', ['src', 'caption']],
    ['minimumAge', []], ['requirement', []], ['detail', ['name']]])
  if (root.tag === 'controller') {
    keys.set('developer', [])
    keys.set('description', [])
  }
  const paths = new Set()
  const result = { screenshots: [], details: [], requirements: [] }
  const count = new Map()
  for (const item of node.children) {
    const { tag, attrs, text: value } = item
    const fields = keys.get(tag)
    check(fields && Object.keys(attrs).length === fields.length &&
      fields.every(key => Object.hasOwn(attrs, key)) && !item.comments && !item.children.length)
    const n = (count.get(tag) || 0) + 1
    check(n <= (['screenshot', 'requirement', 'detail'].includes(tag) ? 8 : 1))
    count.set(tag, n)
    switch (tag) {
      case 'icon':
      case 'screenshot': {
        check(!value)
        const src = imagePath(attrs.src)
        if (tag === 'icon') { result.icon = src; break }
        const key = src.normalize().toLowerCase()
        check(!paths.has(key), 'Repeated screenshot')
        paths.add(key)
        result.screenshots.push({ src, caption: text(attrs.caption) })
        break
      }
      case 'minimumAge':
        check(/^(?:0|[1-9]\d?)$/.test(value))
        result.minimumAge = Number(value)
        break
      case 'requirement': result.requirements.push(text(value)); break
      case 'detail': result.details.push({ name: text(attrs.name, 48), value: text(value) }); break
      case 'developer': result.developer = text(value, 100); break
      case 'description': result.description = text(value, 480); break
    }
  }
  return result
}

module.exports = { mediaPath, imagePath, packageListing, localAssetPath, unambiguousName }
