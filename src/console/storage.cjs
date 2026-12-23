'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { storeID } = require('../runtime/session.cjs')

const marker = 'TeleOS Universal developer storage 1\n'
const limit = 4 * 1024 * 1024
const fileInfo = file => fs.lstatSync(file, { throwIfNoEntry: false })

function requireSafe(value) {
  if (!value) throw new Error('Unrecognized developer state. Original data preserved.')
}

function direct(folder) {
  const info = fileInfo(folder)
  requireSafe(info?.isDirectory() && !info.isSymbolicLink() && fs.realpathSync(folder) === folder &&
    !fileInfo(path.join(folder, '.git')))
}

function child(parent, name) {
  direct(parent)
  const folder = path.join(parent, name)
  if (!fileInfo(folder)) fs.mkdirSync(folder, { mode: 0o700 })
  direct(folder)
  return folder
}

function read(file) {
  const info = fileInfo(file)
  if (!info) return null
  requireSafe(info.isFile() && info.nlink === 1 && info.size <= limit && fs.realpathSync(file) === file)
  return fs.readFileSync(file, 'utf8')
}

function claim(parent, name) {
  direct(parent)
  const folder = path.join(parent, name)
  const tag = path.join(folder, 'owner')
  if (!fileInfo(folder)) {
    fs.mkdirSync(folder, { mode: 0o700 })
    fs.writeFileSync(tag, marker, { flag: 'wx', mode: 0o600 })
  }
  direct(folder)
  requireSafe(read(tag) === marker)
  return folder
}

function verifyTree(directory) {
  direct(directory)
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name)
    // Chromium can retire a SQLite journal while its session stays open
    // between game launches. Only ignore confirmed missing descendants.
    const entry = fileInfo(file)
    if (!entry) continue
    if (entry.isDirectory()) {
      verifyTree(file)
      continue
    }
    requireSafe(entry.isFile() && entry.nlink === 1)
    try { requireSafe(fs.realpathSync(file) === file) } catch (error) {
      if (error.code !== 'ENOENT' || fileInfo(file)) throw error
    }
  }
  direct(directory)
}

// Use only the launcher's own developer checkout. Never search a platform
// app-data directory or infer the location of an existing installation.
function storageBase(appDir, home, disposable) {
  direct(home)
  const root = path.resolve(appDir, '../../..')
  const local = path.join(root, '.local')
  requireSafe(path.basename(appDir) === 'app' && path.basename(path.dirname(path.dirname(appDir))) === 'out' &&
    path.dirname(home) === path.join(local, 'tmp') && /^universal-[a-zA-Z0-9]{6}$/.test(path.basename(home)))
  direct(local)
  return disposable ? home : local
}

function openStorage(base) {
  const root = claim(base, 'console-v1')
  const lock = path.join(root, 'running')
  const ownership = process.pid + ' ' + randomUUID()
  const state = path.join(root, 'state.json')
  const previous = read(lock)
  if (previous !== null) {
    requireSafe(/^[1-9]\d{0,8} [0-9a-f-]{36}$/.test(previous))
    // Signal 0 tests liveness without delivering a signal. Only retire our
    // own marked lock if its former process is conclusively gone.
    try {
      process.kill(Number(previous.split(' ')[0]), 0)
      throw new Error('This developer console is already running')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
      requireSafe(read(lock) === previous)
      fs.unlinkSync(lock)
    }
  }
  fs.writeFileSync(lock, ownership, { flag: 'wx', mode: 0o600 })
  let closed = false
  let original
  function active() {
    direct(root)
    requireSafe(!closed && read(lock) === ownership && read(path.join(root, 'owner')) === marker)
  }
  function close() {
    if (closed) return
    active()
    fs.unlinkSync(lock)
    closed = true
  }
  try {
    original = read(state)
    const values = original === null ? { format: 1 } : JSON.parse(original)
    requireSafe(values?.format === 1 && typeof values === 'object' && !Array.isArray(values))
    function write() {
      active()
      requireSafe(read(state) === original)
      const bytes = JSON.stringify(values) + '\n'
      requireSafe(values.format === 1 && Buffer.byteLength(bytes) <= limit)
      if (original === bytes) return
      const temp = path.join(root, '.writing-' + randomUUID())
      const fd = fs.openSync(temp, 'wx', 0o600)
      try {
        try {
          fs.writeFileSync(fd, bytes)
          fs.fsyncSync(fd)
        } finally {
          fs.closeSync(fd)
        }
        requireSafe(read(state) === original)
        fs.renameSync(temp, state)
        original = bytes
      } finally {
        if (fileInfo(temp)) fs.unlinkSync(temp)
      }
    }
    function sessionRoot() {
      active()
      const directory = child(root, 'games')
      verifyTree(directory)
      return directory
    }
    function gameFolder(id) {
      active()
      const folder = claim(child(root, 'games'), storeID(id))
      const profile = child(folder, 'browser')
      verifyTree(profile)
      return profile
    }
    function photoFolder() {
      active()
      return claim(root, 'MyPhotos')
    }
    function controllerFolder() {
      active()
      return claim(root, 'MyControllers')
    }
    function cartridgeFolder() {
      active()
      return claim(root, 'MyCartridges')
    }
    return Object.freeze({ values, write, gameFolder, sessionRoot, photoFolder, controllerFolder, cartridgeFolder, close })
  } catch (error) {
    close()
    throw error
  }
}

module.exports = { storageBase, openStorage }
