'use strict'
const { createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { gameID } = require('./cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { compareVersions, githubSource } = require('./identity.cjs')
const { identity, numericID } = require('../updates/check.cjs')
const { validCommit } = require('../updates/history.cjs')
const seed = Object.freeze(require('../../reference/gallery-v1.json'))
const archive = require('../../reference/gallery-history-v1.json')
const { reconcileShop, checkedSources, rememberListing } = require('../updates/shop-history.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

// These are actual published XML files, including all same-version snapshots.
// The package builder independently pins the complete archive.
function snapshot(record) {
  check(archive.format === 1)
  return archive.catalogs.find(row => row.version === record.version &&
    row.commit === record.commit && row.digest === record.manifest)
}

function previousXML(record) {
  const item = snapshot(record)
  check(item && hash(item.xml) === record.manifest &&
    (item.sourceMoves === undefined ? undefined : hash(item.sourceMoves)) === record.moves,
    'The original Gallery revision needs verification')
  return Buffer.from(item.xml)
}

function previousMoves(record) {
  const text = snapshot(record)?.sourceMoves
  if (text !== undefined) {
    check(hash(text) === record.moves)
    return Buffer.from(text)
  }
}

function origin(value) {
  identity(value)
  check(githubSource(value.source).identity === githubSource(seed.source).identity &&
    value.owner === seed.owner && value.repository === seed.repository && value.branch === seed.branch &&
    value.tag === undefined, 'Check the public Game Gallery identity')
}

function edition(record) {
  origin(record)
  check(record.id === seed.id && record.policy === 'version' && digest(record.manifest) &&
    (record.moves === undefined || digest(record.moves)))
  const { version, commit, manifest } = record
  if (commit === seed.commit) {
    check(version === seed.version && manifest === seed.manifest && record.moves === seed.moves)
    return 'included'
  }
  if (archive.catalogs.some(row => row.commit === commit)) {
    previousXML(record)
    return 'previous'
  }
  check(compareVersions(seed.version, version) < 0)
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
  check(catalog.manifest === seed.manifest && catalog.version === seed.version &&
    catalog.moves?.digest === seed.moves, 'Unexpected Game Gallery catalog')
  freeCatalog(catalog)
  check(Object.entries(artwork(catalog)).every(([name, value]) => seed[name] === value),
    'Unexpected included Gallery bytes')
  return seed
}

// Preserve the Gallery's original six fields. Optional field seven records
// the prior package review. The shared reader represents the last pin
// explicitly because independent shops may drop a pin temporarily.
function rows(history) {
  check(Array.isArray(history) && history.length <= 4096)
  return history.map(row => {
    check(Array.isArray(row) && (row.length === 6 || row.length === 7))
    const [key, kind, id, pin, owner, repository] = row
    check(digest(key) && numericID(owner) && numericID(repository) && validCommit(pin) &&
      (kind === 'game' ? gameID(id) : kind === 'controller' && controllerID(id)))
    return [key, kind, id, pin, pin, ...row.slice(4)]
  })
}

function compact(history) {
  return Object.freeze(history.map(row => Object.freeze([...row.slice(0, 4), ...row.slice(5)])))
}

function reconcile(catalog, previous = [], restoring = false, retained) {
  freeCatalog(catalog)
  const result = reconcileShop(catalog, rows(previous), restoring, retained)
  return { ...result, history: compact(result.history) }
}

function verifyEvidence(revision, history, sources) {
  return checkedSources(revision, rows(history), sources)
}

function remember(history, item, release) {
  return compact(rememberListing(rows(history), item, release))
}

module.exports = { seed, origin, edition, freeCatalog, artwork, included, reconcile,
  previousXML, previousMoves, verifyEvidence, remember }
