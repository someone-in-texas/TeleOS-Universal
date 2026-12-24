'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { catalog } = require('./catalog.cjs')
const { check } = require('./xml.cjs')
const { gameID } = require('./cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { compareVersions } = require('./identity.cjs')
const { separateProject } = require('./files.cjs')

const limit = 24
const hash = value => createHash('sha256').update(value).digest('hex')
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const shopKey = folder => hash('local/' + folder.normalize())
const sourceKey = name => hash(name.normalize())

// A shop may drop a listing for several editions. Bind IDs and kinds to
// their original sources across the gap, independently of the media cache.
function sources(history) {
  check(Array.isArray(history) && history.length <= 4096)
  const known = new Map(), ids = new Map()
  for (const row of history) {
    check(Array.isArray(row) && row.length === 4)
    const [source, kind, id, pin] = row
    check(valid(source) && !known.has(source) && ['game', 'controller'].includes(kind))
    check(pin === null || (typeof pin === 'string' && /^[a-f0-9]{40}$/.test(pin) && !/^0+$/.test(pin)))
    if (id !== null) {
      check((kind === 'game' ? gameID(id) : controllerID(id)) && !ids.has(id))
      ids.set(id, source)
    }
    known.set(source, row)
  }
  return { known, ids }
}

// Raw XML and paths live only in the personal registration file. Rebuild
// display fields through the ordinary reader before using a saved record.
function restore(entry, library) {
  check(entry && Object.keys(entry).length === 4)
  const { folder, manifest, xml, history } = entry
  separateProject(folder, library)
  check(path.resolve(folder) === folder && valid(manifest) && typeof xml === 'string' && xml.length <= 349528)
  const bytes = Buffer.from(xml, 'base64')
  check(bytes.toString('base64') === xml && hash(bytes) === manifest)
  const shop = catalog(bytes)
  check(shop.policy !== 'release')
  const { known } = sources(history)
  for (const item of shop.entries) {
    const row = known.get(sourceKey(item.sourceKey))
    check(row && row[1] === item.kind && (!item.folder || row[2]) &&
      (!item.expectedID || row[2] === item.expectedID) && row[3] === (item.commit ?? null))
  }
  return { key: shopKey(folder), folder, manifest, xml, history,
    name: shop.name, id: shop.id, version: shop.version, policy: shop.policy }
}

function registrations(value, library) {
  if (value === null) return []
  check(typeof value === 'string' && Buffer.byteLength(value) <= 16 * 1024 ** 2)
  const decoded = JSON.parse(value)
  check(decoded?.version === 1 && Object.keys(decoded).length === 3 && Array.isArray(decoded.entries) &&
    decoded.entries.length <= limit && decoded.checksum === hash(JSON.stringify(decoded.entries)))
  const folders = new Set()
  return decoded.entries.map(entry => {
    const record = restore(entry, library)
    const name = record.folder.normalize().toLowerCase()
    check(!folders.has(name))
    folders.add(name)
    return record
  })
}

function serialize(records) {
  check(records.length <= limit)
  const entries = records.map(({ folder, manifest, xml, history }) => ({ folder, manifest, xml, history }))
  const value = JSON.stringify({ version: 1, entries, checksum: hash(JSON.stringify(entries)) }) + '\n'
  check(Buffer.byteLength(value) <= 16 * 1024 ** 2)
  return value
}

// Local projects can follow increasing versions or changed catalog bytes.
// They have no evidence for a published release or a changed remote pin.
function subscription(folder, shop, bytes, previous) {
  const { manifest, name, id, version, policy } = shop
  check(policy !== 'release' && manifest === hash(bytes), 'Review the catalog and its update policy')
  const restoring = previous?.manifest === manifest
  if (previous) {
    check(previous.folder === folder && previous.id === id && previous.policy === policy, 'Shop identity changed')
    if (!restoring && policy === 'version') {
      check(compareVersions(previous.version, version) < 0, 'The catalog needs a later version')
    }
  }
  const { known, ids } = sources(previous?.history || [])
  for (const item of Object.values(shop.items)) {
    const key = sourceKey(item.entryID.slice(item.kind.length + 1))
    const old = known.get(key)
    const pin = item.commit ?? null
    const id = item.packageID ?? old?.[2] ?? null
    if (old) {
      check(old[1] === item.kind && (!old[2] || id === old[2]), 'Listing identity changed')
      check(!pin || pin === old[3], 'Changing a repository pin requires a separate review')
    }
    if (id) {
      check(!ids.has(id) || ids.get(id) === key, 'Another listing already used this package ID')
      ids.set(id, key)
    }
    if (restoring) check(old && old[2] === id && old[3] === pin, 'Inconsistent listing history')
    known.set(key, [key, item.kind, id, pin])
  }
  check(known.size <= 4096)
  return { key: shopKey(folder), folder, manifest, xml: bytes.toString('base64'), history: [...known.values()],
    name, id, version, policy }
}

module.exports = { limit, subscription, registrations, serialize, sourceKey, shopKey }
