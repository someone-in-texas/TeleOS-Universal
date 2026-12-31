'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { directory, readDirect, info } = require('../packages/files.cjs')

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function check(ok) {
  if (!ok) throw new Error('Check the saved shop files and try again')
}

function location(folder, key) {
  check(digest(key))
  directory(folder)
  return path.join(folder, key + '.json')
}

// Publish immutable bytes before updating the active reference. A conflict
// leaves the prior record and displayed shop alone.
function stage(folder, { bytes, digest }, maximum) {
  check(bytes.length <= maximum && hash(bytes) === digest)
  const file = location(folder, digest)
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
function retire(folder, key, maximum) {
  if (!key) return
  try {
    const file = location(folder(), key)
    const before = info(file)
    if (hash(readDirect(file, maximum)) !== key) return
    const after = info(file)
    if (before.ino === after.ino && before.dev === after.dev && after.nlink === 1n) fs.unlinkSync(file)
  } catch { /* an unavailable old cache cannot undo an accepted catalog */ }
}

function contentCache(folder, maximum) {
  return Object.freeze({
    stage: data => stage(folder(), data, maximum),
    retire: key => retire(folder, key, maximum),
    missing(key) { return !info(location(folder(), key)) },
    read(key) { return readDirect(location(folder(), key), maximum) }
  })
}

module.exports = { contentCache }
