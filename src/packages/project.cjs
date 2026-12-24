'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { readGame } = require('./cartridge.cjs')
const { unambiguousName } = require('./listing.cjs')
const { local, directory, folders, info, portable, readDirect } = require('./files.cjs')
const { identity: stamp, recheck } = require('./tree.cjs')

const manifest = 'cartridge.xml'
const MiB = 1024 ** 2
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const key = name => name.normalize().toLowerCase()
const excluded = new Set(['node_modules', 'myshops', 'mycontrollers', 'myphotos', '__macosx'])
const reserved = /^(?:credentials|secrets?|tokens?|passwords?|receipts?|cookies?|workspace\.local)\./i
const asset = /\.(?:html?|css|js|mjs|wasm|json|txt|xml|csv|bin|dat|glb|gltf|woff2?|ttf|otf|vert|frag|glsl|wgsl)$/i
const picture = /\.(?:png|webp|jpe?g|gif|avif|svg|ico|bmp|tiff?|heic|heif)$/i
const media = /\.(?:mp3|m4a|aac|ogg|oga|opus|wav|flac|aiff|midi?|webm|mp4|vtt|ogv|mpe?g|mov|m4v)$/i

function resource(name) {
  return asset.test(name) || picture.test(name) || media.test(name)
}

function validName(name) {
  return portable(name) && !excluded.has(key(name)) && !reserved.test(name) && !/[#?]/.test(name) &&
    unambiguousName(name)
}

function projectPath(name) {
  const parts = name.split('/')
  check(parts.length <= 64 && Buffer.byteLength(name) <= 1024 && parts.every(validName))
  return parts
}

function projectLimit(total, maximum = 128 * MiB) {
  return Math.min(256 * MiB - total, maximum)
}

function gameFolderName(name) {
  return validName(name) && !/\.asar$/i.test(name)
}

// Public exports are data only. Permit game resources and accompanying
// documentation. Never give a server a way to write installers or tools.
function exportPath(name, folder) {
  const parts = name.split('/')
  if (parts.length > 64 || Buffer.byteLength(name) > 1024 || name !== name.normalize() || name.includes('%') ||
      !parts.every(part => validName(part) && !/\.(?:asar|app|bundle|framework|pkg|plugin|kext)$/i.test(part))) return false
  const file = parts.at(-1)
  return folder || resource(file) || /\.md$/i.test(file) ||
    /^(LICENSE|LICENCE|NOTICE|COPYING|AUTHORS|README)$/i.test(file)
}

function projectFolder(value) {
  const stat = local(value)
  if (stat.isDirectory()) return value
  check(stat.isFile() && path.basename(value) === manifest, 'Choose cartridge.xml or its folder')
  return path.dirname(value)
}

// Inspect only a caller-specified location. A direct manifest wins even
// when invalid. Otherwise consider visible immediate children in name order.
// Return candidates only, without conferring approval to load any of them.
function candidates(root) {
  const identity = directory(root)
  if (info(path.join(root, manifest))) return [root]
  const selected = []
  for (const name of folders(root)) {
    if (!gameFolderName(name)) continue
    const child = path.join(root, name)
    if (info(child)?.isSymbolicLink()) continue
    directory(child)
    if (info(path.join(child, manifest))) selected.push(child)
  }
  directory(root, identity)
  return selected
}

// A uniform, deterministic identity covers the actual files available
// for the runtime, the log and its declared mounts, plus manifest and icon.
function fingerprint(files) {
  const pairs = Array.from(files, ([name, bytes]) => [name, hash(bytes)])
  pairs.sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  return hash(JSON.stringify(pairs))
}

// During installation the manifest is still private to the host. Check
// exactly what the completed directory would expose before publishing it.
function project(value, { stagedManifest, canceled, records } = {}) {
  const folder = projectFolder(value)
  const root = directory(folder)
  if (records) records.push([folder, stamp(root)])
  const files = new Map()
  const names = new Map()
  const visited = new Set()
  let total = 0, entries = 0

  function checked(name) {
    const components = projectPath(name)
    const folded = key(name)
    check(!names.has(folded) || names.get(folded) === name, 'Ambiguous asset name')
    names.set(folded, name)
    return path.join(folder, ...components)
  }
  function get(name, maximum = 128 * MiB) {
    check(!canceled?.())
    if (name === manifest) maximum = 8 * MiB
    if (!files.has(name)) {
      const file = name === manifest && stagedManifest ? stagedManifest : checked(name)
      directory(folder, root)
      const before = records && stamp(info(file))
      const bytes = readDirect(file, projectLimit(total, maximum), name !== manifest)
      if (records) records.push([file, before, hash(bytes)])
      total += bytes.length
      files.set(name, bytes)
    }
    check(files.get(name).length <= maximum)
    return files.get(name)
  }
  function scan(name) {
    if (visited.has(name)) return
    visited.add(name)
    const base = name ? checked(name) : folder
    const identity = directory(base)
    const children = records && []
    if (records) records.push([base, stamp(identity), children])
    const stream = fs.opendirSync(base)
    try {
      for (let entry; (entry = stream.readSync());) {
        check(!canceled?.())
        check(++entries <= 4096, 'Too many local resources')
        const leaf = entry.name
        children?.push(leaf)
        if (leaf.startsWith('.') || excluded.has(key(leaf)) || reserved.test(leaf)) continue
        const relative = name ? name + '/' + leaf : leaf
        check(!entry.isSymbolicLink(), 'Remove resource links before adding this game')
        if (entry.isDirectory()) scan(relative)
        else if (resource(leaf)) {
          check(entry.isFile())
          get(relative)
        }
      }
    } finally { stream.closeSync() }
    directory(base, identity)
  }

  const game = readGame({ get })
  scan(game.prefix.slice(0, -1))
  if (game.source) {
    const exists = name => {
      const file = checked(name)
      const parts = name.split('/')
      let parent = folder
      for (const part of parts.slice(0, -1)) {
        parent = path.join(parent, part)
        if (!info(parent)) return false
        directory(parent)
      }
      return !!info(file)
    }
    const { html, assets } = game.source
    if (exists(html)) {
      get(html)
      if (assets && exists(assets)) scan(assets)
    }
  }
  directory(folder, root)
  if (records) recheck(records, canceled)
  return { folder, files, game, total, fingerprint: fingerprint(files) }
}

module.exports = { project, projectFolder, candidates, gameFolderName, fingerprint, exportPath, projectPath, projectLimit }
