'use strict'
const { isDeepStrictEqual } = require('node:util')
const { contentCache } = require('./catalog-cache.cjs')
const { previewKey, loadPreview, renderPreview, encodePreview, decodePreview, maximum } = require('../updates/preview.cjs')

const capacity = 96 * 1024 ** 2
const count = 32
const digest = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)
function check(ok) {
  if (!ok) throw new Error('Check the saved preview files')
}

function records(raw) {
  if (raw === undefined) return []
  check(raw?.format === 1 && Array.isArray(raw.entries) && raw.entries.length <= count)
  const keys = new Set(), files = new Set()
  let total = 0
  for (const row of raw.entries) {
    check(Array.isArray(row) && row.length === 3)
    const [key, file, size] = row
    check(digest(key) && digest(file) && !keys.has(key) && !files.has(file))
    check(Number.isSafeInteger(size) && size > 0 && size <= maximum)
    keys.add(key)
    files.add(file)
    total += size
    check(total <= capacity)
  }
  return raw.entries
}

// Most recent successful fetch first. Reads never mutate a player's
// settings. Retire a superseded file only after saving the new index.
class PreviewStore {
  #cache
  #saved
  #storage
  #working = false
  #blocked = false

  constructor(storage) {
    this.#storage = storage
    this.#cache = contentCache(() => storage.previewFolder(), maximum)
    this.#saved = structuredClone(storage.values.galleryPreviews)
    try { records(this.#saved) } catch { this.#blocked = true }
  }

  get working() { return this.#working }
  get blocked() { return this.#blocked }

  has(key) {
    return !this.#blocked && records(this.#saved).some(row => row[0] === key)
  }

  #current() {
    this.#storage.checkCurrent()
    check(!this.#blocked && isDeepStrictEqual(this.#storage.values.galleryPreviews, this.#saved))
  }

  read(item) {
    const key = previewKey(item)
    const row = records(this.#saved).find(entry => entry[0] === key)
    if (!row) return
    this.#current()
    const bytes = this.#cache.read(row[1])
    check(bytes.length === row[2])
    return decodePreview(item, bytes, row[1])
  }

  async load(item, { active, signal, reader, details = false, now }) {
    check(active() && !this.#working && typeof reader === 'function' && !signal.aborted)
    this.#working = true
    try {
      this.#current()
      const previous = this.read(item)
      const result = await loadPreview(item, { signal, reader, details, previous, now })
      return this.#save(item, result, previous, active, signal)
    } finally {
      this.#working = false
    }
  }

  // Stage these display-only bytes before publishing the matching shop
  // history, so either both settings references change or neither does.
  save(item, result, { active, signal }, publish) {
    check(!this.#working && active() && !signal.aborted)
    const verified = renderPreview(item, result.record)
    return this.#save(item, verified, this.read(item), active, signal, publish)
  }

  #save(item, result, previous, active, signal, publish) {
    let pending
    try {
      check(active() && !signal.aborted)
      this.#current()
      const key = previewKey(item)
      check(result.record.key === key)
      const encoded = encodePreview(result)
      const rows = records(this.#saved)
      let total = encoded.bytes.length
      const entries = [[key, encoded.digest, total]]
      for (const row of rows) {
        if (row[0] === key) continue
        if (entries.length === count || total + row[2] > capacity) break
        total += row[2]
        entries.push(row)
      }
      const next = { format: 1, entries }
      records(next)
      if (previous) this.read(item)
      pending = this.#cache.stage(encoded)
      this.#current()
      check(active() && !signal.aborted)
      const storage = this.#storage
      storage.values.galleryPreviews = next
      try {
        if (publish) publish(storage)
        else storage.write()
      } catch (error) {
        if (this.#saved === undefined) delete storage.values.galleryPreviews
        else storage.values.galleryPreviews = structuredClone(this.#saved)
        throw error
      }
      pending = null
      this.#saved = structuredClone(next)
      for (const [, file] of rows) {
        if (!entries.some(row => row[1] === file)) this.#cache.retire(file)
      }
      return result
    } finally {
      if (pending?.created) this.#cache.retire(pending.digest)
    }
  }
}

module.exports = { PreviewStore }
