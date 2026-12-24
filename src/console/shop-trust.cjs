'use strict'
const { gallerySeed, galleryInstance, shopRevision } = require('../runtime/shops.cjs')
const { choices, galleryChoice, saveTrust } = require('../runtime/gallery-membership.cjs')
const { publicSlots } = require('../runtime/shop-permissions.cjs')
const { digest } = require('./wishlist.cjs')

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

class ShopTrust {
  constructor(storage) { this.storage = storage }
  get readOnly() { return !choices(this.storage) }

  blocked(shop) {
    const key = publicKey(shop)
    if (key) return publicChoice(this.storage, key) === undefined
    return !gallerySeed(shop) || !galleryChoice(this.storage, galleryInstance(shop))
  }

  trusted(shop) {
    const source = publicKey(shop)
    if (source) return publicChoice(this.storage, source) === true
    return !!gallerySeed(shop) && galleryChoice(this.storage, galleryInstance(shop)) === 'trusted'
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
    if (!gallerySeed(shop)) throw new Error('Check the selected shop')
    saveTrust(this.storage, galleryInstance(shop), value)
  }
}

module.exports = { ShopTrust }
