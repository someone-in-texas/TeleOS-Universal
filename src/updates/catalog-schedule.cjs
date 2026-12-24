'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { seed } = require('../packages/gallery.cjs')

const day = 86400000
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validTime = n => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000

// This scope is only for checking public descriptions and artwork. It
// cannot approve a package or permit contacts with newly added sources.
function binding(item) {
  return hash([item.kind, item.packageID ?? item.expectedID, item.repository.toLowerCase(),
    item.identity.owner, item.identity.repository, item.subdirectory])
}

function sourceReview(shop) {
  const sources = [{ title: shop.name, source: seed.source }]
  const ids = new Set()
  for (const item of Object.values(shop.items)) {
    const key = binding(item)
    ids.add(key)
    sources.push({ title: item.label || item.packageID, source: item.repository +
      (item.subdirectory ? '  ·  ' + item.subdirectory : '') })
  }
  const scope = hash([seed.source, seed.owner, seed.repository, seed.branch, shop.id, [...ids].sort()])
  return Object.freeze({ scope, sources: Object.freeze(sources.map(Object.freeze)),
    permit: item => ids.has(binding(item)) })
}

class CatalogSchedule {
  #saved
  #storage
  constructor(storage) {
    this.#storage = storage
    const raw = this.#saved = structuredClone(storage.values.galleryChecks)
    this.damaged = raw !== undefined && !(raw?.format === 1 && validTime(raw.attempt) &&
      typeof raw.scope === 'string' && /^[a-f0-9]{64}$/.test(raw.scope) && Object.keys(raw).length === 3)
  }

  get enabled() { return !!this.#saved && !this.damaged }

  matches(review) { return this.enabled && review.scope === this.#saved.scope }

  delay(review, checked, now) {
    if (!this.matches(review) || !validTime(checked) || !validTime(now)) return
    const last = Math.max(checked, this.#saved.attempt)
    return Math.max(0, Math.min(day, last + day - now))
  }

  save(review, now) {
    const storage = this.#storage
    if (this.damaged || !validTime(now) || !isDeepStrictEqual(storage.values.galleryChecks, this.#saved)) {
      throw new Error('Check the saved Gallery settings')
    }
    const before = storage.values.galleryChecks
    if (review) storage.values.galleryChecks = { format: 1, scope: review.scope, attempt: now }
    else delete storage.values.galleryChecks
    try {
      storage.write()
      this.#saved = structuredClone(storage.values.galleryChecks)
    } catch (error) {
      if (before === undefined) delete storage.values.galleryChecks
      else storage.values.galleryChecks = before
      throw error
    }
  }
}

module.exports = { CatalogSchedule, sourceReview }
