'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { readDirect, separateProject } = require('../packages/files.cjs')
const { storeID } = require('../runtime/session.cjs')

const marker = 'TeleOS Universal developer storage 1\n'
const limit = 4 * 1024 * 1024
const fileInfo = file => fs.lstatSync(file, { throwIfNoEntry: false, bigint: true })

function requireSafe(value) {
  if (!value) throw new Error('Unrecognized developer state. Original data preserved.')
}

function direct(folder, expected, temporary = false) {
  const info = fileInfo(folder)
  if (temporary && !info) return
  requireSafe(info?.isDirectory() && !info.isSymbolicLink() &&
    (!expected || expected.dev === info.dev && expected.ino === info.ino) &&
    fs.realpathSync(folder) === folder && !fileInfo(path.join(folder, '.git')))
  return info
}

function child(parent, name) {
  direct(parent)
  const folder = path.join(parent, name)
  if (!fileInfo(folder)) fs.mkdirSync(folder, { mode: 0o700 })
  direct(folder)
  return folder
}

function read(file, maximum = limit) {
  if (!fileInfo(file)) return null
  const data = readDirect(file, maximum)
  const value = data.toString('utf8')
  requireSafe(data.equals(Buffer.from(value)))
  return value
}

// Keep large subscriptions independent of settings. Both documents have
// one owner and refuse to replace external changes. Callers check format.
function document(file, maximum, active) {
  active()
  let original = read(file, maximum)
  function current() {
    active()
    requireSafe(read(file, maximum) === original)
    return original
  }
  function write(bytes) {
    current()
    requireSafe(typeof bytes === 'string' && bytes && Buffer.byteLength(bytes) <= maximum)
    if (original === bytes) return
    const temp = path.join(path.dirname(file), '.writing-' + randomUUID())
    const fd = fs.openSync(temp, 'wx', 0o600)
    try {
      try {
        fs.writeFileSync(fd, bytes)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      current()
      fs.renameSync(temp, file)
      original = bytes
    } finally {
      if (fileInfo(temp)) fs.unlinkSync(temp)
    }
  }
  return Object.freeze({ current, write })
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

// Do not include browser filenames or the game ID in support logs.
function profileEntryError(entry) {
  const issue = entry.isSymbolicLink() ? 'a symbolic link'
    : !entry.isFile() ? 'a special file'
      : entry.nlink === 0n ? 'a file with zero links at an occupied path' : 'a file with multiple links'
  return new Error('Unrecognized developer state. Browser profile check found ' + issue +
    '. Original data preserved.')
}

function verifyProfileFile(file, entry) {
  if (!entry.isFile() || entry.nlink !== 1n) throw profileEntryError(entry)
  requireSafe(fs.realpathSync(file) === file)
}

function verifyTree(directory, expected) {
  // Chromium can retire a journal or a temporary cache directory while
  // reopening a session. Only a descendant can disappear. A replacement
  // directory, a link or a missing profile root still blocks launch.
  const original = direct(directory, expected, !!expected)
  if (!original) return
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name)
    const entry = fileInfo(file)
    if (!entry) continue
    try {
      if (entry.isDirectory()) verifyTree(file, entry)
      else {
        // macOS can return a last stat for a LevelDB file being unlinked.
        // Only skip a regular file with no links once the name is gone.
        if (entry.isFile() && entry.nlink === 0n && !fileInfo(file)) continue
        verifyProfileFile(file, entry)
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const current = fileInfo(file)
      if (!current) continue
      // A live Chromium session can recreate a journal between realpath
      // and lstat. Check the new file from scratch once. Never retry an
      // occupied directory, an alias or an unresolved second lookup.
      if (!entry.isFile() || entry.nlink !== 1n) throw error
      verifyProfileFile(file, current)
    }
  }
  direct(directory, original, !!expected)
}

// Use only the launcher's own developer checkout. Never search a platform
// app-data directory or infer the location of an existing installation.
function storageBase(appDir, home, disposable, scope) {
  direct(home)
  const root = path.resolve(appDir, '../../..')
  const local = path.join(root, '.local')
  requireSafe(path.basename(appDir) === 'app' && path.basename(path.dirname(path.dirname(appDir))) === 'out' &&
    path.dirname(home) === path.join(local, 'tmp') && /^universal-[a-zA-Z0-9]{6}$/.test(path.basename(home)))
  direct(local)
  if (disposable) return home
  if (scope === undefined) return local
  requireSafe(typeof scope === 'string' && /^[0-9a-f]{64}$/.test(scope))
  return claim(local, 'profile-' + scope)
}

// A relocated preview uses a distinct marked folder outside the package.
// Never create or inspect that folder during a disposable runtime check.
function previewBase(appData, root, existing = false) {
  const name = 'TeleOS Universal Preview'
  const folder = path.join(appData, name)
  separateProject(folder, root)
  if (existing) {
    direct(appData)
    if (!fileInfo(folder)) return
    direct(folder)
    requireSafe(read(path.join(folder, 'owner'), 128) === marker)
    return folder
  }
  return claim(appData, name)
}

// Review the local binding without opening settings, progress, games or
// receipts. Only the store's original directory can keep its approvals.
function binding(root) {
  direct(root)
  requireSafe(path.basename(root) === 'console-v1' && read(path.join(root, 'owner'), 128) === marker)
  const { dev, ino } = fs.lstatSync(root, { bigint: true })
  const approvalScope = createHash('sha256').update(JSON.stringify([root, String(dev), String(ino)])).digest('hex')
  return { dev, ino, approvalScope }
}

function libraryID(root) {
  return binding(root).approvalScope
}

// A playtest command must not initialize a different library if the
// requested profile has never run here.
function existingBase(local, scope) {
  direct(local)
  let base = local
  if (scope !== undefined) {
    requireSafe(typeof scope === 'string' && /^[0-9a-f]{64}$/.test(scope))
    base = path.join(local, 'profile-' + scope)
    if (!fileInfo(base)) return
    direct(base)
    requireSafe(read(path.join(base, 'owner'), 128) === marker)
  }
  const root = path.join(base, 'console-v1')
  if (!fileInfo(root)) return
  binding(root)
  return base
}

function requestMark(base, id, { beforeReady = false } = {}) {
  const root = path.join(base, 'console-v1')
  const original = libraryID(root)
  const lock = path.join(root, 'running')
  const owner = read(lock, 64)
  requireSafe(owner && /^[1-9]\d{0,8} [0-9a-f-]{36}$/.test(owner))
  const sameLibrary = () => requireSafe(libraryID(root) === original)
  function current() {
    sameLibrary()
    requireSafe(read(lock, 64) === owner)
  }
  return require('./unread.cjs').request(root, owner.split(' ')[1], current, id, { sameLibrary, beforeReady })
}

function openStorage(base) {
  const root = claim(base, 'console-v1')
  const { dev, ino, approvalScope } = binding(root)
  const lock = path.join(root, 'running')
  const session = randomUUID()
  const ownership = process.pid + ' ' + session
  const state = path.join(root, 'state.json')
  const previous = read(lock)
  if (previous !== null) {
    requireSafe(/^[1-9]\d{0,8} [0-9a-f-]{36}$/.test(previous))
    // Signal 0 tests liveness without delivering a signal. Only retire our
    // own marked lock if its former process is conclusively gone.
    try {
      process.kill(Number(previous.split(' ')[0]), 0)
      throw Object.assign(new Error('This developer console is already running'), { code: 'CONSOLE_RUNNING' })
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
      requireSafe(read(lock) === previous)
      fs.unlinkSync(lock)
    }
  }
  fs.writeFileSync(lock, ownership, { flag: 'wx', mode: 0o600 })
  let closed = false, listener
  function active() {
    direct(root)
    const info = fs.lstatSync(root, { bigint: true })
    requireSafe(info.dev === dev && info.ino === ino)
    requireSafe(!closed && read(lock) === ownership && read(path.join(root, 'owner')) === marker)
  }
  function close() {
    if (closed) return
    listener?.close()
    active()
    fs.unlinkSync(lock)
    closed = true
  }
  try {
    function onMark(apply) {
      active()
      requireSafe(!listener && typeof apply === 'function')
      listener = require('./unread.cjs').listen(root, session, active, apply)
      return listener
    }
    const settings = document(state, limit, active)
    const original = settings.current()
    const values = original === null ? { format: 1 } : JSON.parse(original)
    requireSafe(values?.format === 1 && typeof values === 'object' && !Array.isArray(values))
    function write() {
      requireSafe(values.format === 1)
      settings.write(JSON.stringify(values) + '\n')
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
    function galleryFolder() {
      active()
      return claim(claim(claim(root, 'MyShops'), 'Cache'), 'Game Gallery')
    }
    function previewFolder() {
      active()
      return claim(claim(claim(root, 'MyShops'), 'Cache'), 'Previews')
    }
    function publicShopFolder() {
      active()
      return claim(claim(claim(root, 'MyShops'), 'Cache'), 'Repositories')
    }
    function shops() {
      active()
      const parent = claim(root, 'MyShops')
      const folder = claim(parent, 'Subscriptions')
      const book = document(path.join(folder, 'registrations.json'), 16 * 1024 ** 2, () => {
        active()
        for (const dir of [parent, folder]) {
          direct(dir)
          requireSafe(read(path.join(dir, 'owner')) === marker)
        }
      })
      return Object.freeze({ ...book, library: root })
    }
    // A damaged optional notice must not prevent opening the library.
    function notices() { return document(path.join(root, 'teleos-notices.json'), 8192, active) }
    function checkCurrent() { settings.current() }
    return Object.freeze({ values, write, checkCurrent, gameFolder, sessionRoot, photoFolder, controllerFolder, cartridgeFolder,
      notices, shops, galleryFolder, previewFolder, publicShopFolder, approvalScope, onMark, close })
  } catch (error) {
    close()
    throw error
  }
}

module.exports = { storageBase, previewBase, openStorage, libraryID, existingBase, requestMark }
