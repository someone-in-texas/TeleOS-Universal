'use strict'
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { sourceKey } = require('../packages/subscription.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')

// Project a validated catalog for Home. A local review worker only needs
// this conversion, without the public catalog, update or download services.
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

module.exports = { projectShop }
