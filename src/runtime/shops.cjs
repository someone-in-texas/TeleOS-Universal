'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { readShop } = require('../packages/shop.cjs')
const { sourceKey } = require('../packages/subscription.cjs')
const { readLocked, portable } = require('../packages/files.cjs')
const { compareVersions, validNetwork } = require('../packages/identity.cjs')
const { version } = require('../../package.json')
const gallery = require('../packages/gallery.cjs')
const { shopKey } = require('../updates/approvals.cjs')
const { restoreStorefront } = require('../updates/storefront.cjs')
const { GalleryStore } = require('./gallery-store.cjs')
const orbit = require('../../reference/mac/orbit.json')

const hash = data => createHash('sha256').update(data).digest('hex')
const orbitRoot = 'Shops/Orbit Arcade/'
const orbitID = 'local.orbit-arcade'
const verified = new WeakMap()

// Only the host's association with the validated bytes survives here.
// A clone of a projected shop cannot carry its subscription identity.
function freeze(value) {
  if (!value || typeof value !== 'object') return value
  for (const part of Object.values(value)) freeze(part)
  return Object.freeze(value)
}

function shopRevision(shop) { return verified.get(shop)?.revision }
function gallerySeed(shop) { if (shop?.channel === 'included') return shopRevision(shop) }
function galleryInstance(shop) { return verified.get(shop)?.instance }

// Keep the exact package and presentation declarations in the host.
// A projected card, screenshot address or clone cannot select a source.
function recordShop(shop, revision, history, catalog, bytes, instance) {
  const entries = new Map(), folders = new Map(), lookups = new Map(), rolling = new Map()
  const records = new Map(shop.channel === 'public' ? history.map(row => [row[0], row]) : [])
  const cards = new Map(Object.values(shop.items).map(card => [card.entryID, card]))
  for (const entry of catalog.entries) {
    const { kind, repository, commit, subdirectory, cover, screenshots, previews } = entry
    const item = cards.get(entry.id)
    check(item)
    if (entry.folder && !entry.access && !repository) {
      check(shop.channel === 'public' && item.id === entry.packageID && item.folder === entry.folder &&
        entry.package.manifest === item.details.manifest)
      folders.set(item, Object.freeze({ revision, kind, folder: item.folder, expectedID: item.id,
        listing: item.entryID, digest: item.details.manifest }))
      continue
    }
    if (entry.access || entry.folder || !repository) {
      check(shop.channel === 'public')
      continue
    }
    const { packageID: expectedID, identity } = item
    const review = records.get(sourceKey(entry.sourceKey))?.[7]
    const spec = freeze({ kind, expectedID, repository, commit, identity, subdirectory, cover, screenshots, previews,
      ...(review && { review }) })
    if (expectedID && commit && identity) entries.set(item, spec)
    else {
      check(shop.channel === 'public')
      lookups.set(item, spec)
      if (!commit && review) rolling.set(item, freeze({ ...spec, rolling: true, commit: review[1] }))
    }
  }
  check(hash(bytes) === revision.manifest)
  verified.set(freeze(shop), { revision, history, entries, folders, lookups, rolling, bytes: Buffer.from(bytes), instance })
}

function shopEntry(shop, item) { return verified.get(shop)?.entries.get(item) }
function folderEntry(shop, item) { return verified.get(shop)?.folders.get(item) }
function lookupEntry(shop, item) { return verified.get(shop)?.lookups.get(item) }
function rollingEntry(shop, item) { return verified.get(shop)?.rolling.get(item) }
function galleryEntry(shop, item) { if (gallerySeed(shop)) return shopEntry(shop, item) }

function reviewedShop(shop, item) {
  const original = verified.get(shop)
  check(original?.entries.has(item))
  return { revision: { ...original.revision, policy: shop.policy }, bytes: Buffer.from(original.bytes),
    listing: item.entryID }
}

function reviewedGallery(shop, item) {
  check(gallerySeed(shop))
  return reviewedShop(shop, item)
}

function publicView(previous, bytes) {
  const { revision, history, shop: catalog, xml } = restoreStorefront(previous, bytes)
  const media = new Map()
  const shop = projectShop(catalog, media, 'public', { history })
  shop.key = shopKey(revision)
  recordShop(shop, revision, history, catalog, xml)
  return { shop, media }
}

function galleryStore(subscriptions, storage) {
  const shop = subscriptions.included.find(gallerySeed)
  const included = shop && { shop, revision: Object.freeze({ ...gallerySeed(shop), policy: shop.policy }),
    history: verified.get(shop).history }
  return new GalleryStore(storage, included, (previous, next, instance, unavailable) => {
    const media = new Map()
    if (!next) return { publish: () => subscriptions.replaceGallery(previous, undefined, media, unavailable) }
    const catalog = readShop(next.files)
    const result = projectShop(catalog, media, 'included')
    recordShop(result, next.revision, next.history, catalog, next.files.get('TeleOS-Shop.xml'), instance)
    return { shop: result, publish: () => subscriptions.replaceGallery(previous, result, media) }
  }, () => subscriptions.canAdd)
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
  if (!validNetwork(item.kind, item.details.network)) return { reason: 'Unsupported network request' }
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
  const official = channel === 'included' && catalog.id === gallery.seed.id
  const revision = official && gallery.included(catalog)
  const result = projectShop(catalog, media, channel, previous)
  if (official) recordShop(result, revision, gallery.reconcile(catalog).history, catalog,
    files.get('TeleOS-Shop.xml', 256 * 1024))
  return result
}

function projectShop(catalog, media, channel, previous) {
  const { id, name, publisher, description, version, policy, shelves, entries, art, manifest, collectionRevision } = catalog
  const key = hash(channel + '\n' + id)
  const retained = new Map(previous?.history.map(row => [row[0], row]))
  function asset(item) {
    if (!item) return null
    const url = (item === art.music ? 'music/' : 'shop/') + hash(item.bytes) + '.' + item.format
    media.set(url, item.bytes)
    return url
  }
  const keys = new Map()
  const items = Object.fromEntries(entries.map(entry => {
    const { kind, title, summary, genre, artwork, pictures, repository, commit, folder,
      subdirectory, access, note, label, package: pkg } = entry
    const prior = retained.get(sourceKey(entry.sourceKey))
    const packageID = entry.packageID ?? prior?.[2] ?? undefined
    const identity = entry.identity ?? (channel === 'public' && prior?.[5] ?
      { owner: prior[5], repository: prior[6] } : undefined)
    const id = packageID ?? 'unresolved/' + hash(entry.id)
    // Each shelf retains its own first spelling of a repeated source.
    keys.set(entry.id.normalize(), id)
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
    shelves: shelves.map(s => ({ name: s.name, ids: s.members.map(entry => keys.get(entry.normalize())) })),
    art: { background: asset(art.background), logo: asset(art.logo), music: asset(art.music),
      accent: art.accentColor, text: art.textColor } }
  return result
}

module.exports = { presentShop, orbitShop, orbitSource, orbitID, orbitRoot, localOffer, personalOffer,
  gallerySeed, galleryInstance, galleryEntry, reviewedGallery, galleryStore,
  shopRevision, shopEntry, folderEntry, lookupEntry, rollingEntry, reviewedShop, publicView }
