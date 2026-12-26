'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { declaration, saveContract } = require('../packages/cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { artInfo } = require('../packages/art.cjs')
const { imagePath, mediaPath } = require('../packages/listing.cjs')
const { previewLog } = require('../packages/preview-log.cjs')
const { boundedLabel } = require('../packages/characters.cjs')
const { packageVersion } = require('../packages/identity.cjs')
const { identity, packageInfo } = require('./check.cjs')
const { verifiedTag } = require('./releases.cjs')
const { validCommit } = require('./history.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { pinnedListing } = require('./listing.cjs')
const { repositoryListing } = require('./repository.cjs')
const { checkReview } = require('./shop-history.cjs')

const MiB = 1024 ** 2
function check(ok) {
  if (!ok) throw new Error('This preview does not match the reviewed listing')
}

function previewKey(item) {
  const { kind, expectedID, repository, identity, commit, subdirectory, cover, screenshots, previews } = item
  check(!item.access && !item.folder && repository && expectedID && identity && validCommit(commit))
  return createHash('sha256').update(JSON.stringify([kind, expectedID, repository, identity.owner,
    identity.repository, commit, subdirectory, cover, screenshots, previews,
    ...(item.rolling ? ['repository'] : [])])).digest('hex')
}

// A shop can supply its own screenshots or point at the repository root.
// Developer-declared paths are always relative to the package, even for
// games whose runtime lives below that folder.
function plan(item, bytes) {
  const game = item.kind === 'game'
  const pkg = game ? declaration(bytes) : personalProfile(bytes)
  check(pkg.id === item.expectedID)
  const { listing } = pkg
  const prefix = item.subdirectory ? mediaPath(item.subdirectory) + '/' : ''
  const pages = game ? [pkg.entry, pkg.log].filter(Boolean).map(path => pkg.prefix + path) : []
  const icons = [...new Set([pkg.icon?.src, listing?.icon].filter(Boolean).map(imagePath))]
  const names = [...pages, ...icons, manifestFor(item.kind)]
  if (pkg.portable) names.push(pkg.prefix + pkg.portable.path)
  check(new Set(names.map(s => s.normalize().toLowerCase())).size === names.length)
  const curated = item.screenshots
  const own = !curated && listing?.screenshots.length
  const frames = curated ? curated.source === 'repository' ? curated.frames : []
    : own ? listing.screenshots : item.previews ?? []
  check(frames.length <= 8)
  return { pkg, prefix, pages, icons, icon: icons.at(-1),
    images: frames.map(frame => ({ path: (own ? prefix : '') + imagePath(frame.src), caption: frame.caption })) }
}

function current(timestamp, now) {
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= now + 300000
}

function image(bytes, path) { return { ...artInfo(bytes, path), bytes } }

function describe(item, manifest, branch, tag) {
  return Object.freeze({ source: item.repository, owner: item.identity.owner, repository: item.identity.repository,
    commit: item.commit, branch, ...releaseInfo(item.kind, manifest), subdirectory: item.subdirectory, tag })
}

// Reconstruct the displayed fields from the pinned XML on every cache read.
// No preview can be used as a reviewed package, receipt or launch grant.
function renderPreview(item, record, now = Date.now()) {
  const { key, release, manifest, date, details, icon, cover, head, images, log } = record
  check(key === previewKey(item) && current(date, now) && (details === undefined || current(details, now)))
  identity(release)
  packageInfo(release)
  if (!item.rolling) packageVersion(release.version)
  const expected = describe(item, manifest, release.branch, release.tag)
  check(isDeepStrictEqual(release, expected))
  checkReview(item.review, release)
  if (release.policy === 'release') verifiedTag(release.tag, item.commit, release.version)
  else check(release.tag === undefined)
  const { pkg, icon: path, images: frames } = plan(item, manifest)
  if (pkg.portable) saveContract(pkg,record.validator)
  else check(record.validator === undefined)
  check((icon !== undefined) === !!path && (head === undefined || validCommit(head)))
  check(cover === undefined || (item.cover?.mode !== 'override' && head && head !== item.commit && Buffer.isBuffer(cover)))
  const primary = path ? image(icon, path) : pkg.icon?.bytes && image(pkg.icon.bytes)
  const artwork = cover ? image(cover) : primary
  check(Array.isArray(images) && images.length === (details === undefined ? 0 : frames.length))
  check(log === undefined || (details !== undefined && pkg.log && boundedLabel(log, 4000)))
  const pictures = images.map((bytes, i) => ({ image: image(bytes, frames[i].path), caption: frames[i].caption }))
  const assets = new Set([primary, artwork, ...pictures.map(p => p.image)].filter(Boolean))
  let size = 0, pixels = 0
  for (const asset of assets) {
    size += asset.bytes.length
    pixels += asset.width * asset.height
  }
  check(size <= 32 * MiB && pixels <= 80000000)
  const { developer, description, requirements, minimumAge, details: fields } = pkg.listing ?? {}
  const info = pkg.info ?? { title: pkg.name, version: pkg.version, developer, description }
  return { record, release, artwork, pictures, log, info, size, pixels, detail: {
    version: info.version, developer: info.developer, controls: info.controls,
    minPlayers: pkg.playersDeclared ? info.minPlayers : undefined,
    maxPlayers: pkg.playersDeclared ? info.maxPlayers : undefined,
    hasLog: info.hasLog, requirements, age: minimumAge, fields, driver: pkg.driver,
    network: release.network, minimum: release.minimum, manifest: release.digest
  } }
}

async function branchArt(item, pin, previous, now, signal) {
  const { snapshot, prefix } = pin
  const head = snapshot.head
  const date = now()
  if (item.rolling || item.cover?.mode === 'override' || head.commit === item.commit) return { date }
  try {
    identity(head)
    check(isDeepStrictEqual(head, { ...snapshot.revision, commit: head.commit }))
    if (previous?.head === head.commit && previous.cover) return { date, head: head.commit, cover: previous.cover }
    const bytes = await snapshot.coverFile(prefix + manifestFor(item.kind))
    const { icon, pkg } = plan(item, bytes)
    const cover = icon ? await snapshot.coverFile(prefix + icon, previous?.cover ?? previous?.icon)
      : pkg.icon?.bytes ?? previous?.cover
    if (cover) artInfo(cover, icon)
    return { date, head: head.commit, cover }
  } catch {
    signal?.throwIfAborted()
    return { date: previous?.date ?? 0, head: previous?.head, cover: previous?.cover }
  }
}

async function loadPreview(item, options = {}) {
  const { reader, signal, previousCommit } = options
  check(!item.rolling)
  previewKey(item)
  const pin = await pinnedListing(item, { reader, signal, previous: previousCommit })
  return previewFiles(item, pin, options)
}

// Only the explicit desktop preview calls this path. Bind omitted values
// to the selected GitHub revision. A branch or release is a cache key,
// never a curator's pin or authority for automatic checks.
function bind(item, revision, id) {
  identity(revision)
  const { source, owner, repository, commit } = revision
  check(source === item.repository && (!item.commit || item.commit === commit) &&
    (!item.expectedID || item.expectedID === id) &&
    (!item.identity || item.identity.owner === owner && item.identity.repository === repository))
  return Object.freeze({ ...item, expectedID: id, commit, identity: Object.freeze({ owner, repository }),
    ...(!item.commit && { rolling: true }) })
}

async function resolvePreview(item, options) {
  const { repository: source, kind, expectedID, commit, subdirectory } = item
  const { reader, repositories, signal, now } = options
  check(!item.access && !item.folder && !item.rolling && source &&
    (kind === 'game' || kind === 'controller') && (!subdirectory || commit && expectedID))
  signal.throwIfAborted()
  if (commit) {
    check(validCommit(commit) && !(expectedID && item.identity))
    const origin = item.identity ?? {}
    const snapshot = await reader({ source, kind, pin: commit, owner: origin.owner, repository: origin.repository }, signal)
    signal.throwIfAborted()
    const { revision } = snapshot
    identity(revision)
    check(revision.source === source && revision.commit === commit &&
      (!item.identity || origin.owner === revision.owner && origin.repository === revision.repository))
    const id = expectedID ?? releaseInfo(kind, await snapshot.file(manifestFor(kind), limitFor(kind))).id
    const spec = bind(item, revision, id)
    const preview = await loadPreview(spec, { reader: () => snapshot, signal, details: true, now })
    return { spec, preview }
  }
  const selected = await repositoryListing({ source, kind }, { reader: repositories, signal })
  const { release, bytes } = selected
  const spec = bind(item, release, release.id)
  const pin = { ...selected, release: describe(spec, bytes, release.branch, release.tag) }
  const preview = await previewFiles(spec, pin, { signal, details: true, now })
  return { spec, preview }
}

async function previewFiles(item, pin, { signal, details = false, previous, now = Date.now }) {
  const key = previewKey(item)
  const { snapshot, bytes: manifest, release, prefix } = pin
  const { pkg, pages, icons, icon: path, images: frames } = plan(item, manifest)
  const prior = previous?.record
  if (prior) {
    renderPreview(item, prior, now())
    check(isDeepStrictEqual(prior.release, release))
  }
  const tree = await snapshot.index()
  for (const name of [...pages, ...icons]) tree.file(prefix + name, icons.includes(name) ? 4 * MiB : 12 * MiB)
  const icon = path && await snapshot.file(prefix + path, 4 * MiB, prior?.icon)
  const art = await branchArt(item, pin, prior, now, signal)
  const record = { key, release, manifest, icon, ...art, images: prior?.images ?? [],
    details: prior?.details, log: prior?.log }
  if (pkg.portable) record.validator = await snapshot.file(prefix + pkg.prefix + pkg.portable.path,131072,prior?.validator)
  if (details) {
    record.images = []
    for (const { path } of frames) {
      signal?.throwIfAborted()
      const cached = prior?.images[record.images.length]
      record.images.push(await snapshot.file(path, 4 * MiB, cached))
    }
    if (pages[1] && !record.log) {
      try { record.log = previewLog(await snapshot.file(prefix + pages[1], 131072)) } catch { signal?.throwIfAborted() }
    }
    record.details = now()
  }
  signal?.throwIfAborted()
  const result = renderPreview(item, record, now())
  await snapshot.recheck()
  signal?.throwIfAborted()
  return result
}

const maximum = 56 * MiB
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

// Store only the binding, declaration, checked images and optional text.
// The settings record holds the file digest separately.
function encodePreview({ record }) {
  const { key, manifest, icon, head, cover, date, images, details, log, release } = record
  const { branch, tag } = release
  const data = bytes => bytes?.toString('base64')
  const bytes = Buffer.from(JSON.stringify({ format: 1, key, branch, tag, manifest: data(manifest), icon: data(icon),
    validator: data(record.validator),
    head, cover: data(cover), date, images: images.map(data), details, log }) + '\n')
  check(bytes.length <= maximum)
  return { bytes, digest: hash(bytes) }
}

function decodePreview(item, bytes, digest, now) {
  check(Buffer.isBuffer(bytes) && bytes.length <= maximum && hash(bytes) === digest)
  const raw = JSON.parse(bytes)
  const { format, key, branch, tag, head, date, images, details, log } = raw
  check(format === 1 && key === previewKey(item) && Array.isArray(images) && images.length <= 8)
  function data(text) {
    if (text === undefined) return
    check(typeof text === 'string' && text.length > 0 && text.length <= 12 * MiB)
    const bytes = Buffer.from(text, 'base64')
    check(bytes.toString('base64') === text)
    return bytes
  }
  const manifest = data(raw.manifest)
  const release = describe(item, manifest, branch, tag)
  return renderPreview(item, { key, release, date, head, manifest, icon: data(raw.icon), cover: data(raw.cover),
    ...(raw.validator !== undefined && {validator:data(raw.validator)}),
    details, images: images.map(data), log }, now)
}

module.exports = { previewKey, loadPreview, resolvePreview, renderPreview, encodePreview, decodePreview, maximum }
