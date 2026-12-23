'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { readShop } = require('../packages/shop.cjs')
const { readLocked } = require('../packages/files.cjs')
const orbit = require('../../reference/mac/orbit.json')

const hash = data => createHash('sha256').update(data).digest('hex')
const orbitRoot = 'Shops/Orbit Arcade/'
const orbitID = 'local.orbit-arcade'

function localOffer(shop, item) {
  if (!item || shop?.channel !== 'example' || shop.id !== orbitID || item.repository || item.access ||
      item.id !== item.packageID || item.details?.minimum || item.details?.network !== 'offline') return false
  const game = item.kind === 'game' && item.id === orbitID + '.relay' && item.folder === 'packages/Orbit Relay'
  const pad = item.kind === 'controller' && item.id === orbitID + '.pad' && item.folder === 'packages/Orbit Pad'
  return (game || pad) && item.details.manifest ===
    orbit.files[orbitRoot + item.folder + (game ? '/cartridge.xml' : '/Controller.xml')]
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
function presentShop(files, media, channel = 'included') {
  const { id, name, publisher, description, version, shelves, entries, art, manifest, collectionRevision } = readShop(files)
  const key = hash(channel + '\n' + id)
  function asset(item) {
    if (!item) return null
    const url = (item === art.music ? 'music/' : 'shop/') + hash(item.bytes) + '.' + item.format
    media.set(url, item.bytes)
    return url
  }
  const keys = new Map()
  const items = Object.fromEntries(entries.map(entry => {
    const { packageID, kind, title, summary, genre, artwork, pictures, repository, commit, identity, folder,
      subdirectory, access, note, label, package: pkg } = entry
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
  return { id, key, channel, name, publisher, description, version, manifest, collectionRevision, items,
    shelves: shelves.map(s => ({ name: s.name, ids: s.members.map(entry => keys.get(entry)) })),
    art: { background: asset(art.background), logo: asset(art.logo), music: asset(art.music),
      accent: art.accentColor, text: art.textColor } }
}

module.exports = { presentShop, orbitShop, orbitSource, orbitID, orbitRoot, localOffer }
