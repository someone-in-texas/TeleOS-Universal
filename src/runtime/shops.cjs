'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { readShop } = require('../packages/shop.cjs')
const { sourceKey } = require('../packages/subscription.cjs')
const { readLocked, portable } = require('../packages/files.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { version } = require('../../package.json')
const gallery = Object.freeze(require('../../reference/mac/gallery.json'))
const orbit = require('../../reference/mac/orbit.json')

const hash = data => createHash('sha256').update(data).digest('hex')
const orbitRoot = 'Shops/Orbit Arcade/'
const orbitID = 'local.orbit-arcade'
const verified = new WeakSet()

// The exact free catalog, theme and all ordered listing images bind the
// included snapshot to the publicly reviewed revision. Neither a clone of
// the projected object nor a manual registration carries this association.
function verifyGallery(shop) {
  const { entries, art } = shop
  check(shop.manifest === gallery.manifest && shop.version === gallery.version &&
    shop.policy === 'version' && shop.publisher === 'TeleOS' &&
    entries.every(e => e.repository && e.commit && e.identity && e.expectedID && !e.access && e.kind !== 'system'),
    'Unexpected Game Gallery catalog')
  const images = entries.flatMap(item => [item.artwork, ...item.pictures.map(p => p.image)]).filter(Boolean)
  check(hash(images.map(image => hash(image.bytes)).join('')) === gallery.artwork &&
    ['background', 'logo', 'music'].every(key => art[key] && hash(art[key].bytes) === gallery[key]),
    'Unexpected Game Gallery artwork')
}

function freeze(value) {
  if (!value || typeof value !== 'object') return value
  for (const part of Object.values(value)) freeze(part)
  return Object.freeze(value)
}

function gallerySeed(shop) {
  if (verified.has(shop)) return gallery
}

function localOffer(shop, item) {
  if (!item || shop?.channel !== 'example' || shop.id !== orbitID || item.repository || item.access ||
      item.id !== item.packageID || item.details?.minimum || item.details?.network !== 'offline') return false
  const game = item.kind === 'game' && item.id === orbitID + '.relay' && item.folder === 'packages/Orbit Relay'
  const pad = item.kind === 'controller' && item.id === orbitID + '.pad' && item.folder === 'packages/Orbit Pad'
  return (game || pad) && item.details.manifest ===
    orbit.files[orbitRoot + item.folder + (game ? '/cartridge.xml' : '/Controller.xml')]
}

// Return no offer for a repository, an access gate or an unbound item.
// A local package may declare its own upstream. Never follow it here.
function personalOffer(shop, item) {
  if (!item || shop?.channel !== 'local' || shop.items[item.id] !== item || !item.folder ||
      item.repository || item.access || !item.packageID || item.packageID !== item.id ||
      !['game', 'controller'].includes(item.kind) || !item.details ||
      !item.folder.split('/').every(portable)) return
  if (shop.saved) return { reason: 'Refresh this shop first' }
  if (item.details.network !== 'offline') return { reason: 'Requests network access' }
  if (item.details.minimum && compareVersions(version, item.details.minimum) < 0) {
    return { reason: 'Requires TeleOS ' + item.details.minimum }
  }
  if (item.kind === 'game' && (!portable(item.id) || item.id === orbitID + '.relay')) {
    return { reason: 'Game ID unavailable' }
  }
  return { reason: '' }
}

function orbitSource(appDir) {
  return readLocked(path.join(path.dirname(appDir), 'orbit'), orbit.files)
}

function orbitShop(appDir, build, media) {
  const files = Object.entries(build.files).filter(([name]) => name.startsWith('orbit/'))
  if (!files.length) return
  check(files.length === Object.keys(orbit.files).length &&
    files.every(([name, digest]) => orbit.files[name.slice(6)] === digest), 'Unexpected shop selection')
  const data = orbitSource(appDir)
  const shop = presentShop({ get: name => data.get(orbitRoot + name) }, media, 'example')
  check(shop.id === orbitID, 'Unexpected shop identity')
  return shop
}

// Never give Home access to the package tree. Project the validated text
// and use content-based keys in the closed Home media map.
function presentShop(files, media, channel = 'included', previous) {
  const catalog = readShop(files)
  const { id, name, publisher, description, version, policy, shelves, entries, art, manifest, collectionRevision } = catalog
  const official = channel === 'included' && id === gallery.id
  if (official) verifyGallery(catalog)
  const key = hash(channel + '\n' + id)
  const retained = new Map(previous?.history.map(([key, , id]) => [key, id]))
  function asset(item) {
    if (!item) return null
    const url = (item === art.music ? 'music/' : 'shop/') + hash(item.bytes) + '.' + item.format
    media.set(url, item.bytes)
    return url
  }
  const keys = new Map()
  const items = Object.fromEntries(entries.map(entry => {
    const { kind, title, summary, genre, artwork, pictures, repository, commit, identity, folder,
      subdirectory, access, note, label, package: pkg } = entry
    const packageID = entry.packageID ?? retained.get(sourceKey(entry.sourceKey)) ?? undefined
    const id = packageID ?? 'unresolved/' + hash(entry.id)
    keys.set(entry.id, id)
    return [id, {
      id, entryID: entry.id, packageID, kind, label: title, description: summary, genre, note,
      repository, commit, identity, folder, subdirectory, access, curated: !!label,
      cover: asset(artwork), screenshots: pictures.map(({ caption, image }) => ({ caption, src: asset(image) })),
      details: pkg && { version: pkg.info.version, developer: pkg.info.developer, controls: pkg.info.controls,
        minPlayers: pkg.playersDeclared ? pkg.info.minPlayers : undefined,
        maxPlayers: pkg.playersDeclared ? pkg.info.maxPlayers : undefined,
        hasLog: pkg.info.hasLog, requirements: pkg.requirements, age: pkg.minimumAge, fields: pkg.details,
        driver: pkg.driver, network: pkg.network, minimum: pkg.minimum, manifest: pkg.manifest }
    }]
  }))
  check(Object.keys(items).length === entries.length, 'Conflicting package IDs')
  const result = { id, key, channel, name, publisher, description, version, policy, manifest, collectionRevision, items,
    shelves: shelves.map(s => ({ name: s.name, ids: s.members.map(entry => keys.get(entry)) })),
    art: { background: asset(art.background), logo: asset(art.logo), music: asset(art.music),
      accent: art.accentColor, text: art.textColor } }
  if (official) verified.add(freeze(result))
  return result
}

module.exports = { presentShop, orbitShop, orbitSource, orbitID, orbitRoot, localOffer, personalOffer, gallerySeed }
