'use strict'
const { createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { gameID } = require('./cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { compareVersions, githubSource } = require('./identity.cjs')
const { identity, numericID } = require('../updates/check.cjs')
const { validCommit } = require('../updates/history.cjs')
const seed = Object.freeze(require('../../reference/gallery-v1.json'))
const baseline = Object.freeze(require('../../reference/mac/gallery.json'))

const hash = data => createHash('sha256').update(data).digest('hex')
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const keyOf = item => hash(item.sourceKey.normalize())

// Previous bundled revisions recognized by the pinned Mac Gallery reader.
// Match the full tuple before using an included catalog without a cache.
const older = [
  ['1.2.2', '1a9021fcd656c63bcdce39b9383766e200dcd0e9',
    '332a852eb11746e38283e3b41b862992fca617e25747386c969a12cda69862f6'],
  ['1.2.1', '4be6c5bd381f4e9cb8ebd6fca56d5306b7027330',
    '4d267e6694464052a7719f3bf71b7255686cd6e75290cc682ef496fb2d197608'],
  [baseline.version, baseline.commit, baseline.manifest],
  ['1.0.0', '8fc13f4f562d5efe2e1ae9e27205c29733e0fff3',
    'd2bf3b8644411cae91eb0fe1abe5a0ab747e095c093adb5e01844bfbe0d026f8'],
  ['1.1.0', '68b0440d763733f66d3e31f004d6ea4168243fb9',
    '85b35475c021d7ad96bdcddb387c5af02f51aa1ac8dff93d5c31a6c077f58ef1']
]

function origin(value) {
  identity(value)
  check(githubSource(value.source).identity === githubSource(seed.source).identity &&
    value.owner === seed.owner && value.repository === seed.repository && value.branch === seed.branch &&
    value.tag === undefined, 'Check the public Game Gallery identity')
}

function edition(record) {
  origin(record)
  check(record.id === seed.id && record.policy === 'version' && digest(record.manifest))
  const { version, commit, manifest } = record
  if (commit === seed.commit) {
    check(version === seed.version && manifest === seed.manifest)
    return 'included'
  }
  if (older.some(([v, c, d]) => v === version && c === commit && d === manifest)) return 'previous'
  check(!older.some(([, c]) => c === commit) && compareVersions(seed.version, version) < 0)
  return 'newer'
}

function freeCatalog(catalog) {
  check(catalog.id === seed.id && catalog.publisher === 'TeleOS' && catalog.policy === 'version' &&
    catalog.entries.every(item => item.repository && !item.folder && item.commit && item.identity &&
      item.expectedID && !item.access && ['game', 'controller'].includes(item.kind)),
    'The Game Gallery requires free, identified and pinned packages')
}

function artwork(catalog) {
  const images = catalog.entries.flatMap(item =>
    [item.artwork, ...item.pictures.map(picture => picture.image)].filter(Boolean))
  const theme = name => catalog.art[name] ? hash(catalog.art[name].bytes) : null
  return { artwork: hash(images.map(image => hash(image.bytes)).join('')),
    background: theme('background'), logo: theme('logo'), music: theme('music') }
}

function included(catalog) {
  check(catalog.manifest === seed.manifest && catalog.version === seed.version, 'Unexpected Game Gallery catalog')
  freeCatalog(catalog)
  check(Object.entries(artwork(catalog)).every(([name, value]) => seed[name] === value),
    'Unexpected included Gallery bytes')
  return seed
}

// Keep a source's original kind, ID and numeric identity even while the
// source is absent. An item which changes pin needs fresh package evidence.
function reconcile(catalog, previous = [], restoring = false) {
  freeCatalog(catalog)
  check(Array.isArray(previous) && previous.length <= 4096)
  const history = new Map(), ids = new Map(), changed = []
  for (const row of previous) {
    check(Array.isArray(row) && row.length === 6)
    const [key, kind, id, pin, owner, repository] = row
    check(digest(key) && !history.has(key) && !ids.has(id) && numericID(owner) && numericID(repository) &&
      validCommit(pin) && (kind === 'game' ? gameID(id) : kind === 'controller' && controllerID(id)))
    history.set(key, Object.freeze([...row]))
    ids.set(id, key)
  }
  for (const item of catalog.entries) {
    const key = keyOf(item), old = history.get(key)
    const { kind, commit, expectedID: id } = item
    const { owner, repository } = item.identity
    check(!restoring || (old && old[3] === commit))
    check(!ids.has(id) || ids.get(id) === key, 'This package ID already belongs to another listing')
    if (old) {
      check(old[1] === kind && old[2] === id && old[4] === owner && old[5] === repository,
        'A Gallery listing changed identity')
      if (old[3] !== commit) changed.push({ item, previous: old[3] })
    }
    history.set(key, Object.freeze([key, kind, id, commit, owner, repository]))
    ids.set(id, key)
  }
  check(history.size <= 4096)
  return { history: Object.freeze([...history.values()]), changed }
}

module.exports = { seed, origin, edition, freeCatalog, artwork, included, reconcile }
