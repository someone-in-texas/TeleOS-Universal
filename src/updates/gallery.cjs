'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { catalog } = require('../packages/catalog.cjs')
const { readShop } = require('../packages/shop.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { seed, origin, edition, freeCatalog, artwork, included, reconcile } = require('../packages/gallery.cjs')
const { publicSnapshot } = require('./github.cjs')
const { loadPreview } = require('./preview.cjs')

const MiB = 1024 ** 2
const manifest = 'TeleOS-Shop.xml'
const checksum = bytes => createHash('sha256').update(bytes).digest('hex')
const maximum = 48 * MiB

function check(ok) {
  if (!ok) throw new Error('The public Gallery did not match its reviewed edition')
}

// Read only declared shop-owned media. Never follow an external link or
// resolve package art as part of fetching the public catalog.
function paths(shop) {
  const files = new Map()
  function add(name, limit = 4 * MiB) {
    if (name) files.set(name, Math.min(limit, files.get(name) ?? limit))
  }
  add(shop.theme.background)
  add(shop.theme.logo)
  add(shop.theme.music, 12 * MiB)
  for (const item of shop.entries) {
    add(item.cover?.src)
    if (item.screenshots?.source === 'shop') {
      for (const frame of item.screenshots.frames) add(frame.src)
    }
  }
  return files
}

function stamp(revision, catalog) {
  const { source, owner, repository, branch, commit } = revision
  const { id, version, manifest, policy } = catalog
  return Object.freeze({ source, owner, repository, branch, commit, id, version, manifest, policy, ...artwork(catalog) })
}

function sameContent(a, b) {
  return ['manifest', 'artwork', 'background', 'logo', 'music'].every(key => a[key] === b[key])
}

async function opened(previous, reader, signal) {
  signal?.throwIfAborted()
  const { source, owner, repository, branch } = seed
  const live = await reader({ source, owner, repository, branch, kind: 'shop', previous }, signal)
  origin(live.revision)
  return live
}

async function media(live, shop, bytes, signal) {
  const files = new Map([[manifest, bytes]])
  let budget = 32 * MiB
  for (const [name, limit] of paths(shop)) {
    signal?.throwIfAborted()
    const data = await live.file(name, Math.min(budget, limit))
    budget -= data.length
    check(budget >= 0)
    files.set(name, data)
  }
  return files
}

// Even a manually added Gallery must descend from the shipped revision.
// A documentation-only change can leave that exact edition on a later
// branch tip. Bind the review to both, keeping the shipped content stamp.
async function reviewGallery({ reader, signal }) {
  const live = await opened(seed.commit, reader, signal)
  const bytes = await live.file(manifest, 256 * 1024)
  const shop = catalog(bytes)
  freeCatalog(shop)
  const order = compareVersions(seed.version, shop.version)
  check(order < 0 ? live.revision.commit !== seed.commit : order === 0 && seed.manifest === shop.manifest)
  const files = await media(live, shop, bytes, signal)
  const candidate = readShop(files)
  const revision = stamp(order < 0 ? live.revision : included(candidate), candidate)
  check(edition(revision) !== 'previous')
  const { history } = reconcile(candidate)
  check(isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
  return { files, revision, history, tip: live.revision.commit, shop: candidate }
}

async function confirmGallery(tip, { reader, signal }) {
  const live = await opened(seed.commit, reader, signal)
  check(live.revision.commit === tip && isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
}

// The caller owns consent and the previous history. Resolve changed pins
// only within that consent. A failed check never edits the current catalog.
async function refreshGallery(previous, { signal, reader = publicSnapshot, permit = () => false, verify = false } = {}) {
  const { revision: prior, history } = previous
  check(edition(prior) !== 'previous')
  const live = await opened(prior.commit, reader, signal)
  if (live.revision.commit === prior.commit) {
    await live.recheck()
    signal?.throwIfAborted()
    return
  }

  const bytes = await live.file(manifest, 256 * 1024)
  const shop = catalog(bytes)
  freeCatalog(shop)
  const order = compareVersions(prior.version, shop.version)
  if (verify) check(order === 0)
  check(order < 0 || (order === 0 && prior.manifest === shop.manifest))
  const next = reconcile(shop, history)
  check(next.changed.every(({ item }) => permit(item) === true))

  const files = await media(live, shop, bytes, signal)
  const candidate = readShop(files)
  const revision = stamp(live.revision, candidate)
  if (order === 0) check(sameContent(prior, revision))
  for (const change of next.changed) {
    check(permit(change.item) === true)
    await loadPreview(change.item, { reader, signal, previousCommit: change.previous })
  }
  await live.recheck()
  signal?.throwIfAborted()
  if (order === 0) return
  check(edition(revision) === 'newer')
  return { revision, history: next.history, files }
}

// The digest belongs in the host's marked settings. Neither a file name
// nor a checksum stored in a copied catalog is an acceptance record.
function encodeGallery(snapshot) {
  const { revision, history, files } = snapshot
  const entries = Array.from(files, ([name, bytes]) => [name, bytes.toString('base64')])
  const bytes = Buffer.from(JSON.stringify({ format: 1, revision, history, entries }) + '\n')
  check(bytes.length <= maximum)
  return { bytes, digest: checksum(bytes) }
}

function decodeGallery(bytes, digest, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maximum && checksum(bytes) === digest)
  const { format, revision, history, entries } = JSON.parse(bytes)
  check(format === 1 && isDeepStrictEqual(revision, expected) && edition(revision) !== 'previous' &&
    Array.isArray(entries) && entries.length > 0 && entries.length <= 4096)
  const files = new Map()
  for (const row of entries) {
    check(Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && !files.has(row[0]) &&
      typeof row[1] === 'string' && row[1].length <= 16 * MiB)
    const data = Buffer.from(row[1], 'base64')
    check(data.toString('base64') === row[1])
    files.set(row[0], data)
  }
  const parsed = catalog(files.get(manifest))
  freeCatalog(parsed)
  check(files.size === paths(parsed).size + 1)
  const shop = readShop(files)
  if (revision.commit === seed.commit) included(shop)
  const fresh = stamp(revision, shop)
  check(isDeepStrictEqual(fresh, revision))
  const restored = reconcile(parsed, history, true)
  return { revision: fresh, history: restored.history, files }
}

module.exports = { reviewGallery, confirmGallery, refreshGallery, encodeGallery, decodeGallery, maximum, shopPaths: paths }
