'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { seed } = require('../packages/gallery.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { version } = require('../../package.json')

const day = 86400000
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validTime = n => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000

// This scope is only for checking public descriptions and artwork. It
// cannot approve a package or permit contacts with newly added sources.
function binding(item) {
  if (!item?.identity || item.sourcePending || !item.repository || !item.commit || item.access || item.folder || item.rolling ||
      !(item.packageID ?? item.expectedID)) return
  return hash([item.kind, item.packageID ?? item.expectedID, item.repository.toLowerCase(),
    item.identity.owner, item.identity.repository, item.subdirectory])
}

function sourceReview(shop, revision = seed) {
  const sources = [{ title: shop?.name ?? revision.name, source: revision.source }]
  const ids = new Set()
  for (const item of Object.values(shop?.items ?? {})) {
    const key = binding(item)
    if (!key) continue
    ids.add(key)
    sources.push({ title: item.label || item.packageID, source: item.repository +
      (item.subdirectory ? '  ·  ' + item.subdirectory : '') })
  }
  const { source, owner, repository, branch } = revision
  const scope = hash([source, owner, repository, branch, shop?.id ?? revision.id, [...ids].sort()])
  return Object.freeze({ scope, sources: Object.freeze(sources.map(Object.freeze)),
    permit: item => ids.has(binding(item)) })
}

class CatalogSchedule {
  #saved
  #storage
  #slot
  #lastVersion
  #version
  constructor(storage, slot = 'galleryChecks', running = version) {
    this.#storage = storage
    this.#slot = slot
    this.#version = running
    // Keep the exact three-field consent record readable by earlier hosts.
    // A separate stamp can only affect when an existing scope is checked.
    this.#lastVersion = storage.values[slot + 'Version']
    const raw = this.#saved = structuredClone(storage.values[slot])
    this.damaged = raw !== undefined && !(raw?.format === 1 && validTime(raw.attempt) &&
      typeof raw.scope === 'string' && /^[a-f0-9]{64}$/.test(raw.scope) && Object.keys(raw).length === 3)
  }

  get enabled() { return !!this.#saved && !this.damaged }

  matches(review) { return this.enabled && review.scope === this.#saved.scope }

  get afterUpgrade() {
    if (!this.enabled) return false
    // A valid pre-3.0.3 opt-in has no stamp. Check it once on upgrade.
    if (this.#lastVersion === undefined) return true
    try { return compareVersions(this.#version, this.#lastVersion) > 0 } catch { return false }
  }

  delay(review, checked, now) {
    if (!this.matches(review) || !validTime(checked) || !validTime(now)) return
    if (this.afterUpgrade) return 0
    const last = Math.max(checked, this.#saved.attempt)
    return Math.max(0, Math.min(day, last + day - now))
  }

  save(review, now) {
    const storage = this.#storage, slot = this.#slot
    const stamp = slot + 'Version'
    if (this.damaged || !validTime(now) || !isDeepStrictEqual(storage.values[slot], this.#saved) ||
        storage.values[stamp] !== this.#lastVersion) {
      throw new Error('Check the saved catalog settings')
    }
    const before = storage.values[slot]
    if (review) {
      storage.values[slot] = { format: 1, scope: review.scope, attempt: now }
      if (!this.enabled || this.afterUpgrade) storage.values[stamp] = this.#version
    } else {
      delete storage.values[slot]
      delete storage.values[stamp]
    }
    try {
      storage.write()
      this.#saved = structuredClone(storage.values[slot])
      this.#lastVersion = storage.values[stamp]
    } catch (error) {
      if (this.#lastVersion === undefined) delete storage.values[stamp]
      else storage.values[stamp] = this.#lastVersion
      if (before === undefined) delete storage.values[slot]
      else storage.values[slot] = before
      throw error
    }
  }
}

module.exports = { CatalogSchedule, sourceReview }
