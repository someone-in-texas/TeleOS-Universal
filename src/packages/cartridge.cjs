'use strict'
const { createHash } = require('node:crypto')
const { parse, check, single, structure, optional } = require('./xml.cjs')
const { packageVersion, githubSource, updatePolicy } = require('./identity.cjs')
const { mediaPath, packageListing } = require('./listing.cjs')
const { artInfo } = require('./art.cjs')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function gameID(value) {
  return typeof value === 'string' && value.length <= 120 && value.split('.').every(part =>
    /^[a-z][a-z0-9-]{0,62}$/.test(part) && !part.endsWith('-'))
}

function html(value) {
  check(/\.html?$/i.test(mediaPath(value)), 'Expected a local HTML file')
  return value
}

function decimal(text, min, max) {
  check(typeof text === 'string' && /^\+?\d+$/.test(text) && Number(text) >= min && Number(text) <= max)
  return Number(text)
}

function logSource(log) {
  const node = single(log, 'source')
  if (!node) return
  structure(node, ['html', 'assets'], ['import'])
  const imports = new Map()
  for (const item of node.children) {
    structure(item, ['path', 'bundle'])
    const path = mediaPath(item.attrs.path), bundle = mediaPath(item.attrs.bundle)
    const star = bundle.indexOf('*')
    check(!imports.has(path) && /\.(?:js|mjs|css)$/.test(bundle) &&
      (star === -1 || (star === bundle.lastIndexOf('*') && star > bundle.lastIndexOf('/'))))
    imports.set(path, bundle)
  }
  const { assets } = node.attrs
  return { html: html(node.attrs.html), assets: assets === undefined ? undefined : mediaPath(assets), imports }
}

function artwork(icon, files, shop) {
  if (!icon) return
  check(!icon.children.length && Object.keys(icon.attrs).length === 1)
  let bytes
  if (icon.attrs.encoding === 'base64') {
    const text = icon.text.replace(/\s+/gu, '')
    bytes = Buffer.from(text, 'base64')
    check(bytes.toString('base64') === text, 'Invalid inline cover')
  } else {
    check(!icon.text.trim())
    bytes = files.get(mediaPath(icon.attrs.src), (shop ? 4 : 5) * 1024 ** 2)
  }
  const { width, height, format } = artInfo(bytes, shop ? icon.attrs.src : undefined, shop)
  return { width, height, format, bytes, src: icon.attrs.src }
}

// Separate reading a declaration from granting execution. The only inputs
// here are a manifest and a bounded, already captured package file map.
function readGame(files, { shop = false } = {}) {
  const bytes = files.get('cartridge.xml')
  const root = parse(bytes, 8 * 1024 ** 2)
  const { id } = root.attrs
  check(root.tag === 'cartridge' && root.attrs.schema === '1' && gameID(id), 'Invalid cartridge identity')
  structure(root, ['id', 'schema'], ['title', 'developer', 'version', 'updated', 'genre', 'description',
    'controls', 'players', 'runtime', 'input', 'developerLog', 'icon', 'repository', 'updatePolicy',
    'minimumTeleOSVersion', 'shopListing'])
  const title = optional(root, 'title', 80)
  const runtime = single(root, 'runtime')
  check(title && runtime?.attrs.type === 'web', 'A title and web runtime are required')
  structure(runtime, ['type', 'root', 'entry', 'network', 'suspension', 'viewportWidth'])
  const { root: site = '.', network = 'offline', suspension = 'managed', viewportWidth } = runtime.attrs
  check(['offline', 'https'].includes(network) && ['managed', 'cooperative'].includes(suspension))
  const prefix = site === '.' ? '' : mediaPath(site) + '/'
  const entry = html(runtime.attrs.entry ?? 'index.html')
  const page = files.get(prefix + entry)
  check(page?.length, 'Missing cartridge entry')
  const reader = single(root, 'developerLog')
  let log, source
  if (reader) {
    structure(reader, ['src'], ['source'])
    log = html(reader.attrs.src)
    check(log !== entry && files.get(prefix + log)?.length, 'Missing or invalid developer log')
    source = logSource(reader)
  }
  const input = single(root, 'input')
  if (input) structure(input, ['gamepads', 'controllerPanel', 'windowedOnly'])
  const { gamepads = 'standard', controllerPanel, windowedOnly } = input?.attrs || {}
  check(['standard', 'horipad-native'].includes(gamepads))
  // These two values travel in the renderer's startup arguments. Bound
  // the encoded size as well as the size of the XML they came from.
  for (const selector of [controllerPanel, windowedOnly]) {
    check(!selector || Buffer.byteLength(selector) <= 1024, 'Input selector is too long')
  }
  const players = single(root, 'players')
  if (players) structure(players, ['min', 'max'])
  const minPlayers = decimal(players?.attrs.min ?? '1', 1, 4)
  const maxPlayers = decimal(players?.attrs.max ?? '1', minPlayers, 4)
  const updated = optional(root, 'updated', 10)
  if (updated) {
    const date = new Date(updated + 'T00:00:00Z')
    check(/^\d{4}-\d\d-\d\d$/.test(updated) && date.getUTCFullYear() >= 1 &&
      date.toISOString().slice(0, 10) === updated, 'Invalid update date')
  }
  const version = optional(root, 'version', 32)
  const minimum = optional(root, 'minimumTeleOSVersion', 32)
  if (minimum) packageVersion(minimum)
  const repository = optional(root, 'repository', 240)
  const info = Object.freeze({
    id, title, version, minPlayers, maxPlayers, updated, developer: optional(root, 'developer', 100),
    genre: optional(root, 'genre', 40), description: optional(root, 'description', 480),
    controls: optional(root, 'controls', 360), hasLog: !!log, entryHash: page.length <= 2 * 1024 ** 2 ? digest(page) : null
  })
  const metadata = Object.freeze({
    id, title, version, minPlayers, maxPlayers, managed: suspension === 'managed', rawHoripad: gamepads === 'horipad-native',
    panel: controllerPanel ?? null, windowedOnly: windowedOnly ?? null,
    viewportWidth: viewportWidth === undefined ? null : decimal(viewportWidth, 640, 3840)
  })
  return { id, info, metadata, entry, log, source, prefix, network, minimum, playersDeclared: !!players,
    manifest: digest(bytes), repository: repository && githubSource(repository).url,
    policy: updatePolicy(optional(root, 'updatePolicy', 16), version), listing: packageListing(root),
    icon: artwork(single(root, 'icon'), files, shop) }
}

module.exports = { readGame, gameID }
