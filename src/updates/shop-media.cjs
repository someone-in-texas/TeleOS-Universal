'use strict'
const { createHash } = require('node:crypto')
const { fetchMoves, filename } = require('../packages/source-moves.cjs')
const { catalog } = require('../packages/catalog.cjs')
const { readShop } = require('../packages/shop.cjs')
const { imagePath, mediaPath } = require('../packages/listing.cjs')
const { declaration } = require('../packages/cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { limitFor, manifestFor } = require('./manifest.cjs')
const { shopPaths } = require('./gallery.cjs')

const MiB = 1024 ** 2
const maximum = 68 * MiB
const manifest = 'TeleOS-Shop.xml'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function check(ok) {
  if (!ok) throw new Error('Check the catalog files and their declared sizes')
}

// Rebuild the presentation on every open. An accepted list of page names
// proves presence in the reviewed tree only. It contains no page content
// and cannot be used for an installation, preview log or game launch.
function present(files, pages) {
  const used = new Set(), checked = new Set()
  const shop = readShop({
    has: name => files.has(name),
    get(name) { used.add(name); return files.get(name) }
  }, {
    page(name) { checked.add(name); return pages.has(name) }
  })
  check(files.size === used.size && pages.size === checked.size)
  return { shop, xml: Buffer.from(files.get(manifest)) }
}

// Restrict requests to this shop's declared artwork, music and folder
// declarations. A remote package has its own separate source review.
async function fetchMedia(access, xml, signal) {
  const parsed = catalog(xml)
  const files = new Map([[manifest, Buffer.from(xml)]])
  await fetchMoves(access, files, signal)
  const pages = new Set()
  const media = shopPaths(parsed)
  let manifests = 16 * MiB, budget = 32 * MiB
  for (const item of parsed.entries) {
    if (!item.folder) continue
    signal?.throwIfAborted()
    const prefix = item.folder + '/'
    const name = mediaPath(prefix + manifestFor(item.kind))
    const limit = Math.min(manifests, limitFor(item.kind))
    const bytes = await access.file(name, limit)
    check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit && !files.has(name))
    files.set(name, bytes)
    manifests -= bytes.length
    const game = item.kind === 'game'
    const pkg = game ? declaration(bytes) : personalProfile(bytes)
    check(!item.expectedID || item.expectedID === pkg.id)
    if (game) {
      const tree = await access.index()
      for (const path of [pkg.entry, pkg.log].filter(Boolean)) {
        const file = mediaPath(prefix + pkg.prefix + path)
        tree.file(file)
        pages.add(file)
      }
    }
    const pictures = pkg.listing?.screenshots.map(frame => frame.src) ?? []
    for (const path of [pkg.icon?.src, pkg.listing?.icon, ...pictures].filter(Boolean)) {
      media.set(imagePath(prefix + path), 4 * MiB)
    }
  }
  for (const [name, limit] of media) {
    signal?.throwIfAborted()
    const allowed = Math.min(budget, limit)
    check(allowed > 0 && !files.has(name))
    const bytes = await access.file(name, allowed)
    check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= allowed)
    budget -= bytes.length
    files.set(name, bytes)
  }
  signal?.throwIfAborted()
  const view = present(files, pages)
  const entries = Array.from(files, ([key, data]) => [key, data.toString('base64')])
  const bytes = Buffer.from(JSON.stringify({ format: 1, pages: [...pages], entries }) + '\n')
  check(bytes.length <= maximum)
  return { ...view, cache: { bytes, digest: hash(bytes) } }
}

// Reproduce the exact cache digest used by the preceding reader, which
// requested every declared asset but never requested the optional companion.
// Only call on a freshly verified snapshot, never on untrusted cache input.
function priorMediaDigest(cache) {
  const { format, pages, entries } = JSON.parse(cache.bytes)
  const prior = entries.filter(([name]) => name !== filename)
  check(prior.length + 1 === entries.length)
  return hash(Buffer.from(JSON.stringify({ format, pages, entries: prior }) + '\n'))
}

function readMedia(bytes, digest) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maximum && hash(bytes) === digest)
  const raw = JSON.parse(bytes)
  const { format, pages, entries } = raw
  check(format === 1 && Object.keys(raw).length === 3 && Array.isArray(entries) && entries.length <= 4096 &&
    Array.isArray(pages) && pages.length <= 256 && new Set(pages).size === pages.length)
  const files = new Map()
  for (const row of entries) {
    check(Array.isArray(row) && row.length === 2)
    const [name, text] = row
    check(typeof name === 'string' && mediaPath(name) && !files.has(name) && typeof text === 'string' &&
      text.length && text.length <= 16 * MiB)
    const data = Buffer.from(text, 'base64')
    check(text === data.toString('base64'))
    files.set(name, data)
  }
  return present(files, new Set(pages))
}

module.exports = { fetchMedia, readMedia, priorMediaDigest, maximum, manifest }
