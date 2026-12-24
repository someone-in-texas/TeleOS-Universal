'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { createHash, randomUUID } = require('node:crypto')
const { directory, readDirect, info } = require('../packages/files.cjs')
const { edition } = require('../packages/gallery.cjs')
const { refreshGallery, encodeGallery, decodeGallery, maximum } = require('../updates/gallery.cjs')

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function check(ok) {
  if (!ok) throw new Error('Check the saved Game Gallery files and try again')
}

function location(storage, key) {
  check(digest(key))
  const folder = storage.galleryFolder()
  directory(folder)
  return path.join(folder, key + '.json')
}

// Publish immutable bytes before updating the active reference. A conflict
// leaves the prior record and displayed shop alone.
function stage(storage, snapshot) {
  const { bytes, digest } = encodeGallery(snapshot)
  const file = location(storage, digest)
  const created = !info(file)
  if (created) {
    const parent = path.dirname(file)
    const origin = directory(parent)
    const temp = path.join(parent, '.receiving-' + randomUUID())
    const fd = fs.openSync(temp, 'wx', 0o600)
    const own = fs.fstatSync(fd, { bigint: true })
    try {
      try {
        fs.writeFileSync(fd, bytes)
        fs.fsyncSync(fd)
      } finally { fs.closeSync(fd) }
      directory(parent, origin)
      check(readDirect(temp, maximum).equals(bytes))
      fs.linkSync(temp, file)
    } finally {
      directory(parent, origin)
      const current = info(temp)
      if (current && current.ino === own.ino && current.dev === own.dev) fs.unlinkSync(temp)
    }
  }
  check(readDirect(file, maximum).equals(bytes))
  return { digest, created }
}

// Only retire a host-referenced cache with the original digest. Leave an
// unrecognized, changed or shared file untouched.
function retire(storage, key) {
  if (!key) return
  try {
    const file = location(storage, key)
    const before = info(file)
    if (hash(readDirect(file, maximum)) !== key) return
    const after = info(file)
    if (before.ino === after.ino && before.dev === after.dev && after.nlink === 1n) fs.unlinkSync(file)
  } catch { /* an unavailable old cache cannot undo an accepted catalog */ }
}

class GalleryStore {
  #storage
  #display
  #current
  #saved
  #working = false
  #blocked = false
  #legacy = false

  constructor(storage, included, display) {
    this.#storage = storage
    this.#current = included
    this.#display = display
    const saved = this.#saved = structuredClone(storage.values.galleryCatalog)
    if (saved === undefined) return
    try {
      check(saved?.format === 1 && Number.isSafeInteger(saved.checked) && saved.checked >= 0)
      const kind = edition(saved.revision)
      if (kind === 'newer') {
        const bytes = readDirect(location(storage, saved.cache), maximum)
        const next = decodeGallery(bytes, saved.cache, saved.revision)
        this.#adopt(next, display(included.shop, next))
      } else {
        check(saved.cache === undefined)
        this.#legacy = kind === 'previous'
      }
    } catch {
      this.#blocked = true
    }
  }

  get shop() { return this.#current.shop }
  get checked() { return this.#blocked || this.#legacy ? 0 : this.#saved?.checked ?? 0 }
  get blocked() { return this.#blocked }
  get working() { return this.#working }

  #adopt({ revision, history }, view) {
    view.publish()
    this.#current = { revision, history, shop: view.shop }
  }

  #verify() {
    this.#storage.checkCurrent()
    check(isDeepStrictEqual(this.#storage.values.galleryCatalog, this.#saved))
    const key = this.#saved?.cache
    if (key) check(hash(readDirect(location(this.#storage, key), maximum)) === key)
  }

  async refresh({ reader, permit, signal, active, now = Date.now }) {
    check(!this.#blocked && !this.#working && typeof reader === 'function' && active())
    this.#working = true
    let pending
    try {
      this.#verify()
      const next = await refreshGallery(this.#current, { reader, permit, signal })
      check(active() && !signal.aborted)
      const storage = this.#storage
      const view = next && this.#display(this.shop, next)
      const old = this.#saved?.cache
      if (next) pending = stage(storage, next)
      const cache = pending?.digest ?? old
      this.#verify()
      const checked = now()
      check(Number.isSafeInteger(checked) && checked >= 0 && active() && !signal.aborted)
      const record = { format: 1, revision: (next ?? this.#current).revision, checked, ...(cache && { cache }) }
      storage.values.galleryCatalog = record
      try { storage.write() } catch (error) {
        if (this.#saved === undefined) delete storage.values.galleryCatalog
        else storage.values.galleryCatalog = structuredClone(this.#saved)
        throw error
      }
      this.#saved = structuredClone(record)
      this.#legacy = false
      pending = null
      if (next) this.#adopt(next, view)
      if (cache !== old) retire(storage, old)
      return !!next
    } finally {
      if (pending?.created) retire(this.#storage, pending.digest)
      this.#working = false
    }
  }
}

module.exports = { GalleryStore }
