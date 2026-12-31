'use strict'
const { createHash } = require('node:crypto')
const { boundedLabel } = require('../packages/characters.cjs')
const { previousEntries } = require('../runtime/shops.cjs')
const { trimmed } = require('../packages/identity.cjs')

const hash = text => createHash('sha256').update(text).digest('hex')
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const limit = 1024
const title = value => boundedLabel(value, 80) && trimmed(value) === value &&
  !/[/\\]|^@|^bearer |github[.]com|github_pat_|gh[pousr]_/iu.test(value)

function shopKey(shop) {
  return shop.key || hash('included\n' + (shop.id || shop.name))
}

function sourceID(item) {
  return item.entryID || (item.kind || 'game') + '/folder/' + item.id
}

function evidence(shop, item) {
  const key = shopKey(shop)
  const id = hash((item.repository ? '' : key + '\n') + sourceID(item))
  const kind = item.kind || 'game'
  const fallback = kind === 'game' ? 'Game' : 'Controller'
  const value = typeof item.label === 'string' ? trimmed(item.label) : ''
  const slug = item.repository?.toLowerCase().split('/').slice(-2)
  const safe = title(value) && (item.curated || !slug?.includes(value.toLowerCase()))
  return { id, kind, title: safe ? value : fallback, shopKey: key,
    ...(item.packageID && { package: hash(item.packageID) }),
    ...(item.identity && { origin: hash(item.identity.owner + '/' + item.identity.repository) }) }
}

function agrees(saved, current) {
  if (saved.kind !== current.kind) return false
  for (const field of ['package', 'origin']) {
    if (saved[field] !== current[field] && (saved[field] || current.shopKey !== saved.shopKey)) return false
  }
  return true
}

function valid(items) {
  const fields = ['id', 'shopKey', 'title', 'kind', 'package', 'origin']
  return Array.isArray(items) && items.length <= limit && items.every(item => item &&
    Object.keys(item).every(key => fields.includes(key)) && digest(item.id) && digest(item.shopKey) &&
    [item.package, item.origin].every(value => value === undefined || digest(value)) &&
    title(item.title) && ['controller', 'game'].includes(item.kind)) &&
    new Set(items.map(item => item.id)).size === items.length
}

// A bookmark can lead back to a current listing or an unavailable tile.
// No caller can use these records to resolve a URL, install, update or play.
class Wishlist {
  constructor(items = []) {
    if (!valid(items)) throw new Error('Check the saved wishlist')
    this.saved = new Map(items.map(item => [item.id, Object.freeze({ ...item })]))
  }

  get items() { return [...this.saved.values()] }
  get size() { return this.saved.size }

  // A matching prior bookmark is useful even while the player postpones
  // review. It never moves between subscriptions or grants authority.
  previous(shop, item, current) {
    for (const point of previousEntries(shop, item)) {
      const saved = this.saved.get(hash(point.entryID))
      if (saved && saved.shopKey === current.shopKey && saved.package && saved.package === current.package &&
          saved.kind === 'game' && saved.origin === hash(point.owner + '/' + point.repository)) return saved
    }
  }

  contains(shop, item) {
    if (!this.size || shop.items[item.id] !== item) return false
    const current = evidence(shop, item)
    const saved = this.saved.get(current.id)
    return saved ? agrees(saved, current) : !!this.previous(shop, item, current)
  }

  toggle(shop, item) {
    if (shop.items[item.id] !== item) throw new Error('Open the current listing again.')
    const current = evidence(shop, item)
    const saved = this.saved.get(current.id)
    if (!saved) {
      const prior = this.previous(shop, item, current)
      if (prior) {
        this.saved.delete(prior.id)
        return
      }
    }
    if (saved) {
      if (!agrees(saved, current)) throw new Error('Package identity changed. Review the saved item in Wishlist.')
      this.saved.delete(saved.id)
    } else {
      if (this.size >= limit) throw new Error('Remove a wishlist item to make room.')
      this.saved.set(current.id, Object.freeze(current))
    }
  }

  remove(id) { this.saved.delete(id) }

  matches(shops) {
    if (!this.size) return []
    const found = new Map()
    for (const shop of shops) {
      for (const listing of Object.values(shop.items)) {
        const current = evidence(shop, listing)
        const prior = this.previous(shop, listing, current)
        if (prior) found.set(prior.id, { shop, listing })
        const saved = this.saved.get(current.id)
        if (saved && agrees(saved, current) && (!found.has(saved.id) || saved.shopKey === current.shopKey)) {
          found.set(saved.id, { shop, listing })
        }
      }
    }
    return this.items.map(item => ({ item, ...found.get(item.id) }))
  }
}

module.exports = { Wishlist, shopKey, sourceID, digest, hash }
