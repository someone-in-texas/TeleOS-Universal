'use strict'
const { gallerySeed, shopRevision } = require('../runtime/shops.cjs')
const { publicSlots } = require('../runtime/shop-permissions.cjs')
const { hash, digest } = require('./wishlist.cjs')

function galleryKey(shop) {
  const seed = gallerySeed(shop)
  if (!seed) return
  return hash([seed.source, seed.owner, seed.repository, seed.branch, shop.id, shop.policy].join('\n'))
}

function publicKey(shop) {
  const revision = shopRevision(shop)
  if (revision && shop.channel === 'public') return publicSlots(revision).trust
}

function publicChoice(storage, key) {
  const saved = storage.values[key]
  if (!digest(storage.approvalScope)) return
  if (saved === undefined) return false
  if (saved?.format === 1 && digest(saved.scope) && saved.source === key && saved.trusted === true &&
      Object.keys(saved).length === 4) return saved.scope === storage.approvalScope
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

  blocked(shop) {
    const key = publicKey(shop)
    return key ? publicChoice(this.storage, key) === undefined : this.readOnly
  }

  trusted(shop) {
    const source = publicKey(shop)
    if (source) return publicChoice(this.storage, source) === true
    const key = galleryKey(shop)
    const values = read(this.storage)
    return !!(key && values && (!values.has(key) || values.get(key) === 'trusted'))
  }

  save(shop, value) {
    const source = publicKey(shop)
    if (source) {
      const { storage } = this
      if (this.blocked(shop) || typeof value !== 'boolean') throw new Error('Check the saved shop preferences')
      storage.checkCurrent()
      const before = storage.values[source]
      if (value) storage.values[source] = { format: 1, source, scope: storage.approvalScope, trusted: true }
      else delete storage.values[source]
      try { storage.write() } catch (error) {
        if (before === undefined) delete storage.values[source]
        else storage.values[source] = before
        throw error
      }
      return
    }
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
