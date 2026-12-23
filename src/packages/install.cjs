'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { directory, info, portable, readDirect, readLocked } = require('./files.cjs')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const same = (a, b) => a && b && a.ino === b.ino && a.dev === b.dev
const manifest = 'cartridge.xml'

// Never use rename over a destination. Reserve an unused directory, verify
// its inactive contents, then publish the manifest as the last operation.
// A suspended, interrupted or partial copy without a manifest cannot start.
function installGame(root, name, files, expected, verify) {
  check(portable(name) && files.size === Object.keys(expected).length && files.size > 1 && files.has(manifest))
  const pending = Object.create(null)
  let budget = 64 * 1024 ** 2
  for (const [key, bytes] of files) {
    check(key.split('/').every(portable) && Buffer.isBuffer(bytes) && bytes.length && bytes.length <= budget &&
      Object.hasOwn(expected, key) && digest(bytes) === expected[key], 'Incomplete package')
    budget -= bytes.length
    if (key !== manifest) pending[key] = expected[key]
  }
  const target = path.join(root, name)
  const staged = path.join(root, '.manifest-' + randomUUID())
  const folders = new Map([[root, directory(root)]])
  const owned = new Map()
  let published = false

  function requireFolder(parent) {
    for (let folder = parent; ; folder = path.dirname(folder)) {
      check(folders.has(folder))
      directory(folder, folders.get(folder))
      if (folder === root) return
    }
  }
  function make(folder) {
    requireFolder(path.dirname(folder))
    fs.mkdirSync(folder, { mode: 0o700 })
    folders.set(folder, directory(folder))
  }
  function write(file, bytes) {
    requireFolder(path.dirname(file))
    const fd = fs.openSync(file, 'wx', 0o600)
    try {
      const before = fs.fstatSync(fd, { bigint: true })
      owned.set(file, { before, bytes })
      try { fs.writeFileSync(fd, bytes) } catch (error) {
        // A failed write can leave an empty file or a short prefix.
        const size = fs.fstatSync(fd, { bigint: true }).size
        if (size < bytes.length) owned.set(file, { before, bytes: bytes.subarray(0, Number(size)) })
        throw error
      }
      fs.fsyncSync(fd)
      check(same(before, info(file)))
    } finally { fs.closeSync(fd) }
  }
  function remove(file, record) {
    try {
      requireFolder(path.dirname(file))
      const stat = info(file)
      if (!same(record.before, stat) || stat.nlink !== 1n || stat.size !== BigInt(record.bytes.length)) return
      if (record.bytes.length && !readDirect(file, record.bytes.length).equals(record.bytes)) return
      if (same(record.before, info(file))) fs.unlinkSync(file)
    } catch {
      // A changed file or folder belongs to the user. Leave it for review.
    }
  }

  try {
    check(verify() === true, 'Installation canceled')
    requireFolder(root)
    check(!info(target), 'The game folder already exists')
    write(staged, files.get(manifest))
    make(target)
    for (const [key, bytes] of files) {
      if (key === manifest) continue
      const parts = key.split('/')
      const leaf = parts.pop()
      let parent = target
      for (const part of parts) {
        parent = path.join(parent, part)
        if (!folders.has(parent)) make(parent)
      }
      write(path.join(parent, leaf), bytes)
    }
    readLocked(target, pending)
    check(verify() === true, 'Installation canceled')
    for (const folder of folders.keys()) requireFolder(folder)
    for (const [file, record] of owned) check(same(record.before, info(file)), 'Staged package changed')
    readLocked(target, pending)
    check(digest(readDirect(staged, 8 * 1024 ** 2)) === expected[manifest], 'Staged manifest changed')
    requireFolder(root)
    requireFolder(target)
    fs.linkSync(staged, path.join(target, manifest))
    published = true
    requireFolder(root)
    if (same(owned.get(staged).before, info(staged))) fs.unlinkSync(staged)
    readLocked(target, expected)
    return target
  } finally {
    if (!published) {
      for (const [file, record] of owned) remove(file, record)
      for (const folder of [...folders.keys()].reverse()) {
        if (folder === root) continue
        try {
          requireFolder(folder)
          fs.rmdirSync(folder)
        } catch {
          // Never recursively erase a replacement folder or extra files.
        }
      }
    }
  }
}

module.exports = { installGame }
