'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { timestamp, check, dimensions, maxFile, original, copy, isID } = require('./format.cjs')
const { inspect, annotate } = require('./png.cjs')
const { decode, encode, fit } = require('./pixels.cjs')
const { render } = require('./filters.cjs')

const identity = info => [info.dev, info.ino].join(':')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const key = meta => meta.id.toUpperCase()

class PhotoStore {
  constructor(directory) {
    this.dir = directory
    this.identity = identity(fs.lstatSync(directory))
    this.known = new Map()
    this.strip = null
    this.verifyDirectory()
  }

  verifyDirectory() {
    const info = fs.lstatSync(this.dir)
    check(info.isDirectory() && !info.isSymbolicLink() && identity(info) === this.identity &&
      fs.realpathSync(this.dir) === this.dir && !fs.lstatSync(path.join(this.dir, '.git'), { throwIfNoEntry: false }))
  }

  read(name) {
    this.verifyDirectory()
    check(path.basename(name) === name && !/[\\/:]/.test(name) && /\.png$/i.test(name))
    const file = path.join(this.dir, name)
    const stat = fs.lstatSync(file)
    check(stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maxFile && fs.realpathSync(file) === file)
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
    try {
      const current = fs.fstatSync(fd)
      check(identity(stat) === identity(current) && current.isFile() && current.nlink === 1 && stat.size === current.size)
      const bytes = Buffer.allocUnsafe(current.size)
      let position = 0
      while (position < bytes.length) {
        const count = fs.readSync(fd, bytes, position, bytes.length - position, position)
        check(count > 0)
        position += count
      }
      const final = fs.fstatSync(fd)
      check(final.size === position && final.mtimeMs === current.mtimeMs)
      const frame = inspect(bytes)
      return { frame, record: { name, digest: digest(bytes), meta: frame.metadata } }
    } finally {
      fs.closeSync(fd)
    }
  }

  index() {
    this.verifyDirectory()
    const known = new Map()
    let skipped = 0
    for (const name of fs.readdirSync(this.dir).sort()) {
      if (name.startsWith('.') || !/\.png$/i.test(name)) continue
      try {
        const { record } = this.read(name)
        const id = key(record.meta)
        check(!known.has(id))
        known.set(id, record)
      } catch { skipped++ }
    }
    this.known = known
    this.strip = null
    return { photos: Array.from(known.values(), value => value.meta), skipped }
  }

  source(id) {
    check(isID(id))
    const item = this.known.get(id.toUpperCase())
    check(item)
    const { frame, record } = this.read(item.name)
    check(item.digest === record.digest)
    return frame
  }

  write(image, meta) {
    const data = annotate(image, meta)
    const id = key(meta)
    this.verifyDirectory()
    check(!this.known.has(id))
    const name = timestamp(meta).slice(0, 19).replaceAll(':', '-') + ' ' + id + '.png'
    const stage = '.' + randomUUID() + '.png'
    const file = path.join(this.dir, stage)
    const fd = fs.openSync(file, 'wx', 0o600)
    const own = identity(fs.fstatSync(fd))
    try {
      try {
        fs.writeFileSync(fd, data)
        fs.fsyncSync(fd)
      } finally { fs.closeSync(fd) }
      const { record } = this.read(stage)
      check(isDeepStrictEqual(record.meta, meta) && record.digest === digest(data))
      this.verifyDirectory()
      check(identity(fs.lstatSync(file)) === own)
      // Link without replacement on the same filesystem. An existing name
      // or unsupported operation is an error, never a reason to overwrite.
      fs.linkSync(file, path.join(this.dir, name))
      this.known.set(id, { ...record, name })
      return record.meta
    } finally {
      this.verifyDirectory()
      const info = fs.lstatSync(file, { throwIfNoEntry: false })
      if (info?.isFile() && identity(info) === own) fs.unlinkSync(file)
    }
  }

  capture(bytes, origin, version, at, offset, header) {
    const page = inspect(bytes, false)
    if (!header) return this.write(bytes, original(origin, version, page.width, page.height, at, offset))
    const bar = inspect(header, false)
    check(origin.source === 'TeleOS' && origin.screen === 'Developer Log' && bar.width === page.width)
    const width = page.width, height = bar.height + page.height
    dimensions(width, height)
    const rgba = Buffer.concat([decode(bar).rgba, decode(page).rgba])
    return this.write(encode({ width, height, rgba }), original(origin, version, width, height, at, offset))
  }

  preview(id, effect, limit) {
    check(Number.isInteger(limit) && limit > 0 && limit <= 4096)
    // Each filter request revalidates the file. Reuse one bounded, unfiltered
    // thumbnail across the effect strip instead of inflating eight full images.
    const frame = this.source(id)
    const digest = this.known.get(key(frame.metadata)).digest
    const hit = this.strip?.digest === digest && this.strip.limit === limit
    const image = hit ? this.strip.image : fit(decode(frame), limit)
    if (limit <= 224) this.strip = { digest, limit, image }
    return encode(render(image, effect))
  }

  copy(id, effect, now) {
    const frame = this.source(id)
    const meta = copy(frame.metadata, effect, now)
    const bytes = encode(render(decode(frame), effect))
    return this.write(bytes, meta)
  }
}

module.exports = { PhotoStore }
