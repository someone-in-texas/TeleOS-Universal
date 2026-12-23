'use strict'
const { gallerySeed } = require('../runtime/shops.cjs')
const { hash, digest } = require('./wishlist.cjs')

function galleryKey(shop) {
  const seed = gallerySeed(shop)
  if (!seed) return
  return hash([seed.source, seed.owner, seed.repository, seed.branch, shop.id, shop.policy].join('\n'))
}

// A missing override can use the included Gallery default. A damaged
// preference cannot. Read the stored choice again on every decision.
function read(storage) {
  const raw = storage.values.shopTrust
  if (raw === undefined) return new Map()
  if (raw?.version !== 1 || !Array.isArray(raw.entries) || raw.entries.length > 128) return
  const values = new Map()
  for (const row of raw.entries) {
    if (!Array.isArray(row) || row.length !== 2 || !digest(row[0]) || values.has(row[0]) ||
        !['trusted', 'review'].includes(row[1])) return
    values.set(...row)
  }
  return values
}

class ShopTrust {
  constructor(storage) { this.storage = storage }
  get readOnly() { return !read(this.storage) }

  trusted(shop) {
    const key = galleryKey(shop)
    const values = read(this.storage)
    return !!(key && values && (!values.has(key) || values.get(key) === 'trusted'))
  }

  save(shop, value) {
    const key = galleryKey(shop)
    const choices = read(this.storage)
    if (!key || !choices || typeof value !== 'boolean' || (!choices.has(key) && choices.size >= 128)) {
      throw new Error('Check the saved shop preferences')
    }
    choices.set(key, value ? 'trusted' : 'review')
    const { values } = this.storage
    const previous = values.shopTrust
    values.shopTrust = { version: 1, entries: [...choices] }
    try { this.storage.write() } catch {
      if (previous === undefined) delete values.shopTrust
      else values.shopTrust = previous
      throw new Error('The game trust setting could not be saved')
    }
  }
}

module.exports = { ShopTrust }
