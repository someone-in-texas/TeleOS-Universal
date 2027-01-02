'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { catalog } = require('../packages/catalog.cjs')
const { fetchMoves, readMoves, filename } = require('../packages/source-moves.cjs')
const { readShop } = require('../packages/shop.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { seed, origin, edition, freeCatalog, artwork, included, reconcile,
  previousXML, previousMoves, verifyEvidence, remember } = require('../packages/gallery.cjs')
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
  return Object.freeze({ source, owner, repository, branch, commit, id, version, manifest, policy, ...artwork(catalog),
    ...(catalog.moves && { moves: catalog.moves.digest }) })
}

function sameContent(a, b) {
  return ['manifest', 'moves', 'artwork', 'background', 'logo', 'music'].every(key => a[key] === b[key])
}

async function opened(previous, reader, signal, recover = false) {
  signal?.throwIfAborted()
  const { source, owner, repository, branch } = seed
  const live = await reader({ source, owner, repository, branch, kind: 'shop', previous, ...(recover && { recover }) }, signal)
  origin(live.revision)
  return live
}

async function declarations(live, shop, bytes, signal) {
  const files = new Map([[manifest, bytes]])
  await fetchMoves(live, files, signal)
  if (files.has(filename)) shop.moves = readMoves(files.get(filename), shop.id, shop.entries)
  return files
}

async function media(live, shop, files, signal, previous) {
  let budget = 32 * MiB
  for (const [name, limit] of paths(shop)) {
    signal?.throwIfAborted()
    // Reuse artwork only when the live Git tree confirms the exact file.
    // The bundled reader is bounded and throws on missing paths.
    const cached = previous?.has?.(name) ? previous.get(name, limit) : undefined
    const data = await live.file(name, Math.min(budget, limit), cached)
    budget -= data.length
    check(budget >= 0 && !files.has(name))
    files.set(name, data)
  }
  return readShop(files)
}

// Select historical XML only after checking the exact public subscription.
// Current reviewed artwork also appears in the historical catalogs. Version
// 1.0 used a retired theme, so render the original listings without a theme.
function previousGallery(revision, bundled, retained, sources) {
  check(edition(revision) === 'previous')
  const xml = previousXML(revision)
  const parsed = catalog(xml)
  freeCatalog(parsed)
  check(parsed.version === revision.version)
  const omitTheme = revision.version === '1.0.0'
  const files = new Map([[manifest, xml]])
  if (revision.moves) files.set(filename, previousMoves(revision))
  for (const [name, max] of paths(omitTheme ? { ...parsed, theme: {} } : parsed)) {
    files.set(name, bundled.get(name, max))
  }
  const shop = readShop(files, { omitTheme })
  if (!omitTheme) check(sameContent(stamp(revision, shop), revision))
  const restored = reconcile(shop, retained, !!retained, sources)
  return { revision, history: restored.history, files, omitTheme, ...(restored.sources && { sources: restored.sources }) }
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
  const files = await declarations(live, shop, bytes, signal)
  const candidate = await media(live, shop, files, signal)
  const revision = stamp(order < 0 ? live.revision : included(candidate), candidate)
  check(edition(revision) !== 'previous')
  const { history, sources } = reconcile(candidate)
  check(isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
  return { files, revision, history, ...(sources && { sources }), tip: live.revision.commit, shop: candidate }
}

async function confirmGallery(tip, { reader, signal }) {
  const live = await opened(seed.commit, reader, signal)
  check(live.revision.commit === tip && isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
}

// Recovery only reopens the exact accepted commit. Stored history survives
// loss of the media cache. A missing proof cannot be supplied by the tip.
async function recoverGallery(previous, { reader = publicSnapshot, signal }) {
  const { revision, history } = previous
  edition(revision)
  const sources = verifyEvidence(revision, history, previous.sources)
  const live = await opened(revision.commit, reader, signal, true)
  const original = live.revision.commit === revision.commit ? live : live.accepted
  origin(original.revision)
  check(original.revision.commit === revision.commit)
  const bytes = await original.file(manifest, 256 * 1024)
  const shop = catalog(bytes)
  check(shop.manifest === revision.manifest)
  const files = await declarations(original, shop, bytes, signal)
  const candidate = await media(original, shop, files, signal)
  check(isDeepStrictEqual(stamp(original.revision, candidate), revision))
  const restored = reconcile(candidate, history, true, sources)
  check(isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
  return { revision, history: restored.history, files, ...(sources && { sources }) }
}

// Resolve changed pins only within the prior consent. A declared move is
// deliberately left pending. Its new repository is checked on player review.
async function refreshGallery(previous, { signal, reader = publicSnapshot, permit = () => false, verify = false } = {}) {
  const { revision: prior, history } = previous
  edition(prior)
  const sources = verifyEvidence(prior, history, previous.sources)
  const live = await opened(prior.commit, reader, signal)
  if (live.revision.commit === prior.commit) {
    check(isDeepStrictEqual(await live.recheck(), live.revision))
    signal?.throwIfAborted()
    return
  }
  const bytes = await live.file(manifest, 256 * 1024)
  const shop = catalog(bytes)
  freeCatalog(shop)
  const order = compareVersions(prior.version, shop.version)
  if (verify) check(order === 0)
  check(order < 0 || (order === 0 && prior.manifest === shop.manifest))
  const files = await declarations(live, shop, bytes, signal)
  const next = reconcile(shop, history, false, sources)
  check(next.changed.every(({ item }) => permit(item) === true))
  const candidate = await media(live, shop, files, signal, previous.files)
  let revision = stamp(live.revision, candidate)
  if (order === 0) check(sameContent(prior, revision))
  if (order < 0 && shop.version === seed.version && revision.commit !== seed.commit) {
    // A later documentation commit can serve the exact bundled edition.
    // Prove both lines of ancestry and pin the fully checked seed bytes.
    const tip = await opened(seed.commit, reader, signal)
    check(isDeepStrictEqual(tip.revision, live.revision) && isDeepStrictEqual(await tip.recheck(), live.revision))
    revision = stamp(included(candidate), candidate)
  }
  for (const change of next.changed) {
    check(permit(change.item) === true)
    const { release } = await loadPreview(change.item, { reader, signal, previousCommit: change.previous })
    next.history = remember(next.history, change.item, release)
  }
  check(isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
  if (order === 0) return
  const kind = edition(revision)
  if (kind === 'included') included(candidate)
  check(kind !== 'previous')
  return { revision, history: next.history, files, ...(next.sources && { sources: next.sources }) }
}

// The digest belongs in the host's marked settings. Keep player decisions
// outside the immutable snapshot. Legacy cache bytes retain their encoding.
function encodeGallery(snapshot) {
  const { revision, history, files } = snapshot
  const entries = Array.from(files, ([name, bytes]) => [name, bytes.toString('base64')])
  const bytes = Buffer.from(JSON.stringify({ format: 1, revision, history, entries }) + '\n')
  check(bytes.length <= maximum)
  return { bytes, digest: checksum(bytes) }
}

// A pre-move reader cached the manifest and every declared image, with
// no companion or separate decision history. Only reconstruct a missing
// companion from the identical, verified bundle. Never infer a move.
function earlierReader(revision) {
  const { moves, ...prior } = seed
  if (!moves || !revision || revision.moves !== undefined) return false
  if (revision.commit !== seed.commit) {
    // Older readers could already have cached an intermediate public
    // revision. All move-aware snapshots in this archive share the same
    // companion and included media. Require the exact identity and bytes.
    if (!previousMoves({ ...revision, moves })) return false
    const { version, commit, manifest } = revision
    Object.assign(prior, { version, commit, manifest })
  }
  return isDeepStrictEqual(revision, { ...prior, policy: 'version' })
}

function restoreEarlierReader(old, bytes, bundled) {
  check(earlierReader(old.revision) && old.cache && old.evidence === undefined)
  const prior = { ...old.revision, moves: seed.moves }
  const files = prior.commit === seed.commit ? bundled : previousGallery(prior, bundled).files
  const candidate = readShop(files)
  if (prior.commit === seed.commit) included(candidate)
  const revision = stamp(prior, candidate)
  check(isDeepStrictEqual(prior, revision))
  const saved = bytes && decode(bytes, old.cache, old.revision, undefined, true)
  const { history, sources, changed } = reconcile(candidate, saved?.history)
  check(!changed.length && !sources.retired.length && !sources.skipped.length &&
    (!saved || isDeepStrictEqual(saved.history, history)))
  verifyEvidence(revision, history, sources)
  return { revision, history, files, sources }
}

function decodeGallery(bytes, digest, expected, retained) {
  return decode(bytes, digest, expected, retained, false)
}

function decode(bytes, digest, expected, retained, earlier) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maximum && checksum(bytes) === digest)
  const value = JSON.parse(bytes)
  const { format, revision, entries } = value
  const history = retained?.history ?? value.history
  check(format === 1 && Object.keys(value).length === 4 && isDeepStrictEqual(revision, expected) &&
    Array.isArray(entries) && entries.length > 0 && entries.length <= 4096)
  if (earlier) check(earlierReader(revision))
  else edition(revision)
  if (retained) {
    check(Array.isArray(value.history) && value.history.length === history.length)
    for (const [i, saved] of value.history.entries()) {
      const row = history[i]
      check(isDeepStrictEqual(row, saved) || (saved.length === 6 && row.length === 7 &&
        isDeepStrictEqual(row.slice(0, 6), saved) && row[3] === row[6][1]))
    }
  }
  const sources = verifyEvidence(revision, history, retained?.sources)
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
  check(files.size === paths(parsed).size + 1 + Number(files.has(filename)))
  const shop = readShop(files)
  if (!earlier && revision.commit === seed.commit) included(shop)
  const fresh = stamp(revision, shop)
  check(isDeepStrictEqual(fresh, revision))
  const restored = reconcile(shop, history, true, sources)
  return { revision: fresh, history: restored.history, files, ...(sources && { sources }) }
}

module.exports = { earlierReader, restoreEarlierReader, reviewGallery, confirmGallery, refreshGallery, recoverGallery, previousGallery,
  encodeGallery, decodeGallery, maximum, shopPaths: paths }
