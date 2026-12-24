'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { parse, check, single, structure: shape, leaf } = require('./xml.cjs')
const { packageVersion, githubSource, updatePolicy, trimmed } = require('./identity.cjs')
const { boundedLabel } = require('./characters.cjs')
const { gameID } = require('./cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { mediaPath, imagePath } = require('./listing.cjs')

const digest = value => createHash('sha256').update(value).digest('hex')
// Swift lowercased() maps each scalar independently. Whole-string
// JavaScript casing would turn a final Greek sigma into a different key.
const key = value => Array.from(value, scalar => scalar.toLowerCase()).join('').normalize()

// XMLDocument consumes one leading byte order mark when returning
// stringValue. A trailing mark is still a forbidden format character.
const trim = value => trimmed(value.replace(/^\uFEFF/, ''))
const structure = (node, attributes, children) => shape(node, attributes, children, trim)

function display(value, limit) {
  check(boundedLabel(value, limit), 'Expected a single line of shop text')
  return value
}

function field(node, key, limit = 120) {
  return display(trim(node.attrs[key] ?? ''), limit)
}

function optional(node, tag, limit, strip = true) {
  const value = leaf(node, tag)
  if (value !== undefined) return display(strip ? trim(value) : value, limit)
}

function path(node, tag, validate = mediaPath) {
  const value = optional(node, tag, 1024, false)
  if (value) return validate(value)
}

function theme(node) {
  if (!node) return {}
  structure(node, [], ['background', 'logo', 'music', 'accentColor', 'textColor'])
  function color(name) {
    const value = optional(node, name, 7)
    check(!value || /^#[0-9a-fA-F]{6}$/.test(value), 'Invalid shop color')
    return value
  }
  const music = path(node, 'music')
  check(!music || /\.(?:mp3|wav)$/i.test(music), 'Use MP3 or PCM WAV music')
  return { background: path(node, 'background', imagePath), logo: path(node, 'logo', imagePath), music,
    accentColor: color('accentColor'), textColor: color('textColor') }
}

// A declared website is inert metadata. Never resolve its host, send user
// information, or infer ownership or access rights from an address.
function access(node) {
  if (!node) return
  structure(node, ['type', 'url'])
  return accessPage(field(node, 'type'), field(node, 'url', 512))
}

function accessPage(type, url) {
  check(['purchase', 'age-check', 'account'].includes(type) && typeof url === 'string' && url.length <= 512 &&
    /^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._~!$&'()*+,;=:/-]*)?$/.test(url), 'Invalid access declaration')
  const host = url.slice(8).split('/')[0].toLowerCase()
  check(host.length <= 253 && host.includes('.') && /[a-z]$/.test(host) &&
    !/\.(?:local|localhost)$/.test(host) && host.split('.').every(label =>
      label.length && label.length <= 63 && !/^-|-$/.test(label)), 'Invalid access host')
  return Object.freeze({ type, url })
}

function identity(node) {
  if (!node) return
  structure(node, ['owner', 'repository'])
  function number(name) {
    const raw = field(node, name, 19)
    check(/^[1-9][0-9]*$/.test(raw) && BigInt(raw) <= 9223372036854775807n, 'Invalid numeric GitHub ID')
    return raw
  }
  return { owner: number('owner'), repository: number('repository') }
}

function cover(node) {
  if (!node) return
  structure(node, ['src', 'mode'])
  const { src, mode = 'fallback' } = node.attrs
  check(['fallback', 'override'].includes(mode), 'Invalid cover mode')
  return { src: imagePath(src), mode }
}

function frames(node, tag) {
  const images = node.children.filter(child => child.tag === tag)
  if (!images.length) return
  check(images.length <= 8, 'Too many screenshots')
  const seen = new Set()
  return images.map(image => {
    structure(image, ['src', 'caption'])
    const src = imagePath(image.attrs.src)
    check(!seen.has(key(src)), 'Duplicate screenshot')
    seen.add(key(src))
    return { src, caption: field(image, 'caption', 160) }
  })
}

function screenshots(node) {
  if (!node) return
  structure(node, ['source'], ['screenshot'])
  const { source = 'shop' } = node.attrs
  const images = frames(node, 'screenshot')
  check(images && ['shop', 'repository'].includes(source), 'Invalid screenshot set')
  return { source, frames: images }
}

function listing(node) {
  structure(node, ['id'], ['folder', 'repository', 'commit', 'subdirectory', 'label', 'note', 'access', 'identity',
    'description', 'genre', 'cover', 'screenshots', 'preview'])
  const kind = node.tag === 'cartridge' ? 'game' : 'controller'
  const expectedID = node.attrs.id === undefined ? undefined : field(node, 'id')
  check(!expectedID || (kind === 'game' ? gameID(expectedID) : controllerID(expectedID)), 'Invalid package ID')
  const folder = path(node, 'folder')
  const raw = optional(node, 'repository', 240)
  check(!!folder !== !!raw, 'Choose one folder or repository')
  const repository = raw && githubSource(raw).url
  const commit = optional(node, 'commit', 40)
  check(!commit || (repository && /^[0-9a-f]{40}$/.test(commit) && !/^0+$/.test(commit)), 'Invalid shop pin')
  const subdirectory = path(node, 'subdirectory')
  const source = folder ? 'folder/' + folder : repository.toLowerCase()
  const sourceKey = source + (subdirectory ? '/' + subdirectory : '')
  const entry = {
    id: kind + '/' + sourceKey, sourceKey, kind, expectedID, folder, repository, commit, subdirectory,
    label: optional(node, 'label', 80), note: optional(node, 'note', 240), description: optional(node, 'description', 480),
    genre: optional(node, 'genre', 40), access: access(single(node, 'access')), identity: identity(single(node, 'identity')),
    cover: cover(single(node, 'cover')), previews: frames(node, 'preview'), screenshots: screenshots(single(node, 'screenshots'))
  }
  check(repository || (!entry.access && !entry.identity), 'Access and identity require a repository')
  if (subdirectory || entry.previews || entry.screenshots?.source === 'repository') {
    check(commit && expectedID, 'A repository preview or subdirectory needs a pinned package ID')
  }
  check(!entry.previews || !entry.screenshots, 'Choose previews or screenshots')
  return entry
}

// Only compare canonical spellings to merge duplicate declarations.
// Keep the first spelling for display, hashing and exact file lookups.
function comparable(name, value) {
  if (['label', 'note', 'description', 'genre'].includes(name)) return value.normalize()
  if (name === 'cover') return [value.mode, value.src.normalize()]
  const captions = frames => frames.map(({ src, caption }) => [src.normalize(), caption.normalize()])
  if (name === 'previews') return captions(value)
  if (name === 'screenshots') return [value.source, captions(value.frames)]
  return value
}

function merge(first, item) {
  check(first.kind === item.kind && first.commit === item.commit, 'Conflicting kinds or pins')
  for (const name of ['expectedID', 'label', 'note', 'description', 'genre', 'cover', 'previews', 'screenshots',
    'identity', 'access']) {
    if (item[name] === undefined) continue
    if (first[name] === undefined) first[name] = item[name]
    else check(isDeepStrictEqual(comparable(name, first[name]), comparable(name, item[name])), 'Conflicting repeated listing')
  }
  check(!first.previews || !first.screenshots, 'Choose previews or screenshots')
}

// Match the pinned reader, including a valid empty shop with no collections.
// A source can occupy several shelves but is counted only once per shop.
function catalog(bytes) {
  const root = parse(bytes, 256 * 1024)
  check(root.tag === 'shop' && root.attrs.format === '1', 'Unsupported shop format')
  structure(root, ['format'], ['id', 'name', 'publisher', 'version', 'updatePolicy', 'description', 'theme', 'collection'])
  const id = optional(root, 'id', 120)
  const name = optional(root, 'name', 80), publisher = optional(root, 'publisher', 100)
  const description = optional(root, 'description', 480), version = optional(root, 'version', 32)
  check(gameID(id) && id.includes('.') && name && publisher && description, 'Missing or invalid shop details')
  packageVersion(version)
  const policy = updatePolicy(optional(root, 'updatePolicy', 16), version) ?? 'version'
  const shelves = [], labels = new Set(), items = new Map()
  let references = 0
  for (const group of root.children.filter(child => child.tag === 'collection')) {
    structure(group, ['name'], ['cartridge', 'controller'])
    const name = field(group, 'name', 80)
    check(shelves.length < 32 && !labels.has(key(name)) && group.children.length, 'Invalid shop collection')
    labels.add(key(name))
    const members = new Map()
    for (const child of group.children) {
      check(++references <= 512, 'Too many listings')
      const item = listing(child)
      const source = item.sourceKey.normalize()
      if (items.has(source)) merge(items.get(source), item)
      else {
        check(items.size < 128, 'Too many shop sources')
        items.set(source, item)
      }
      if (!members.has(source)) members.set(source, item.id)
    }
    shelves.push({ name, members: [...members.values()] })
  }
  const entries = [...items.values()]
  const ids = entries.map(entry => entry.expectedID).filter(Boolean)
  check(ids.length === new Set(ids).size, 'Conflicting package IDs')
  const membership = entries.map(item => item.id).sort((a, b) =>
    Buffer.compare(Buffer.from(a.normalize()), Buffer.from(b.normalize()))).join('\n')
  return { id, name, publisher, description, version, policy, theme: theme(single(root, 'theme')), shelves, entries,
    manifest: digest(bytes), collectionRevision: digest(membership) }
}

module.exports = { catalog, accessPage }
