'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { randomUUID, createHash } = require('node:crypto')

// Reject links, alternate streams, device syntax and path aliases before
// reading a selected file. Never treat a desktop archive as a directory.
function assertDirect(value) {
  if (!value) throw new Error('Use a local folder and a regular file without links')
}

function local(file) {
  assertDirect(typeof file === 'string' && path.isAbsolute(file) && path.normalize(file) === file &&
    !file.includes('\0') && !file.startsWith('//') && !/\.asar(?:[\\/]|$)/i.test(file))
  if (process.platform === 'win32') {
    assertDirect(/^[a-z]:\\/i.test(file) && !file.slice(2).includes(':'))
  }
  // Each prefix is already normalized. Check the file type at every step
  // without joining and normalizing the entire path again. Identity and
  // timestamps below still use the full bigint result after resolution.
  let at = path.parse(file).root.length
  for (;;) {
    const next = file.indexOf(path.sep, at)
    const part = next < 0 ? file : file.slice(0, next)
    const stat = fs.lstatSync(part, { throwIfNoEntry: false })
    assertDirect(stat && !stat.isSymbolicLink())
    if (next < 0) break
    at = next + 1
  }
  assertDirect(fs.realpathSync.native(file).normalize() === file.normalize())
  return info(file)
}

function portable(name) {
  return typeof name === 'string' && !!name && name.trim() === name && Buffer.byteLength(name) <= 240 &&
    !/^[.~]|[. ]$|[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)
}

const info = file => fs.lstatSync(file, { throwIfNoEntry: false, bigint: true })
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino

function directory(folder, identity) {
  const stat = local(folder)
  assertDirect(stat?.isDirectory() && !stat.isSymbolicLink() && (!identity || same(identity, stat)))
  return stat
}

// A user-selected project can be a file or its containing directory. Only
// resolve exact declared resources, never arbitrary paths from a document.
function selection(file, filename, expected, observed) {
  const folder = local(file).isDirectory() ? file : path.dirname(file)
  assertDirect(file === folder || path.basename(file) === filename)
  const identity = directory(folder)
  return {
    folder,
    has(name) {
      const parts = name.split('/')
      assertDirect(parts.every(portable))
      directory(folder, identity)
      const file = path.join(folder, ...parts)
      directory(path.dirname(file))
      return !!info(file)
    },
    get(name, max) {
      const parts = name.split('/')
      assertDirect(parts.every(portable))
      directory(folder, identity)
      const bytes = readDirect(path.join(folder, ...parts), max, false, observed)
      if (expected) assertDirect(expected[name] === createHash('sha256').update(bytes).digest('hex'))
      directory(folder, identity)
      return bytes
    }
  }
}

function separateProject(folder, library) {
  assertDirect(typeof folder === 'string' && folder.length <= 4096 && path.isAbsolute(folder) &&
    path.normalize(folder) === folder && path.dirname(folder) !== folder && !/[\p{Cc}\p{Cf}]/u.test(folder))
  const name = path.resolve(folder).normalize().toLowerCase()
  const root = path.resolve(library).normalize().toLowerCase()
  assertDirect(name !== root && !name.startsWith(root + path.sep) && !root.startsWith(name + path.sep))
}

// Library.discover uses the path, even for an unplayed game whose ID
// or title would place it elsewhere. Compare Unicode in normalized order.
function pathOrder(a, b) {
  return Buffer.compare(Buffer.from(a.normalize()), Buffer.from(b.normalize())) ||
    Buffer.compare(Buffer.from(a), Buffer.from(b))
}

function folders(root, limit = 128) {
  directory(root)
  const names = []
  const dir = fs.opendirSync(root)
  try {
    let count = 0
    for (let entry; (entry = dir.readSync());) {
      if (++count > 1024) throw new Error('Too many library items')
      if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isSymbolicLink())) continue
      if (names.length === limit) throw new Error('Too many package folders')
      names.push(entry.name)
    }
  } finally { dir.closeSync() }
  return names.sort(pathOrder)
}

function readDirect(file, limit, allowEmpty = false, observed) {
  return readFile(file, limit, allowEmpty, observed, 1n)
}

// Only recovery can identify both names of a half-published entry. All
// ordinary file reads, including other files in that tree, stay single-link.
function readLinkedEntry(file, staged, limit) {
  assertDirect(path.dirname(path.dirname(file)) === path.dirname(staged) &&
    ['cartridge.xml', 'Controller.xml'].includes(path.basename(file)) && path.basename(staged).startsWith('.manifest-'))
  const pair = local(staged)
  assertDirect(pair.isFile() && pair.nlink === 2n && same(pair, local(file)))
  const bytes = readFile(file, limit, false, undefined, 2n)
  const now = local(staged)
  assertDirect(same(pair, local(file)) && same(pair, now) && now.nlink === 2n &&
    now.size === pair.size && now.ctimeNs === pair.ctimeNs && now.mtimeNs === pair.mtimeNs)
  return bytes
}

function readFile(file, limit, allowEmpty, observed, links) {
  const stat = local(file)
  assertDirect(stat?.isFile() && stat.nlink === links && (allowEmpty || stat.size > 0n) && stat.size <= limit)
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
  const fd = fs.openSync(file, flags)
  try {
    function current() {
      const now = fs.fstatSync(fd, { bigint: true })
      assertDirect(same(stat, now) && now.isFile() && now.nlink === links && now.size === stat.size &&
        stat.mtimeNs === now.mtimeNs && stat.ctimeNs === now.ctimeNs)
    }
    current()
    const bytes = Buffer.alloc(Number(stat.size))
    for (let i = 0; i < bytes.length;) {
      const n = fs.readSync(fd, bytes, i, bytes.length - i, i)
      assertDirect(n > 0)
      i += n
    }
    current()
    local(file)
    assertDirect(same(stat, info(file)))
    observed?.(file, stat, bytes)
    return bytes
  } finally {
    fs.closeSync(fd)
  }
}

// A host-owned lock lists every file, including the notices. Reject extras
// and aliases, and only return the very bytes that matched the lock.
function readLocked(root, expected, max = 64 * 1024 ** 2, emptyDirectories = []) {
  const children = new Map([['', new Set()]])
  const result = new Map()
  for (const [name, hash] of Object.entries(expected)) {
    const parts = name.split('/')
    assertDirect(parts.every(portable) && /^[0-9a-f]{64}$/.test(hash))
    let prefix = ''
    for (const [i, part] of parts.entries()) {
      children.get(prefix).add(part)
      prefix += part + '/'
      if (i + 1 < parts.length && !children.has(prefix)) children.set(prefix, new Set())
    }
  }
  assertDirect(children.get('').size > 0)
  for (const name of emptyDirectories) {
    assertDirect(portable(name) && !children.get('').has(name))
    children.get('').add(name)
    children.set(name + '/', new Set())
  }
  const origin = directory(root)
  for (const [prefix, names] of children) {
    const parent = path.join(root, prefix.slice(0, -1))
    const identity = directory(parent)
    const stream = fs.opendirSync(parent)
    try {
      for (let item = stream.readSync(); item; item = stream.readSync()) {
        assertDirect(names.delete(item.name))
        const name = prefix + item.name
        if (children.has(name + '/')) {
          assertDirect(item.isDirectory() && !Object.hasOwn(expected, name))
          continue
        }
        assertDirect(item.isFile())
        const bytes = readDirect(path.join(parent, item.name), max)
        assertDirect(createHash('sha256').update(bytes).digest('hex') === expected[name])
        max -= bytes.length
        result.set(name, bytes)
      }
      assertDirect(names.size === 0)
    } finally { stream.closeSync() }
    directory(parent, identity)
  }
  directory(root, origin)
  return result
}

// Only a new directory can receive a validated manifest. A hard link places
// complete bytes without replacing a file at the final path. A volume that
// cannot provide this operation declines the import.
function installManifest(root, name, filename, bytes, verify) {
  assertDirect(portable(name) && portable(filename) && Buffer.isBuffer(bytes) && bytes.length)
  const origin = directory(root)
  const stage = path.join(root, '.import-' + randomUUID())
  const dest = path.join(root, name)
  const file = path.join(dest, filename)
  const fd = fs.openSync(stage, 'wx', 0o600)
  let own, created, published = false
  try {
    try {
      own = fs.fstatSync(fd, { bigint: true })
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    verify()
    directory(root, origin)
    assertDirect(!info(dest))
    fs.mkdirSync(dest, { mode: 0o700 })
    created = directory(dest)
    assertDirect(same(own, info(stage)) && readDirect(stage, bytes.length).equals(bytes))
    directory(root, origin)
    directory(dest, created)
    fs.linkSync(stage, file)
    published = true
  } finally {
    directory(root, origin)
    if (same(own, info(stage))) fs.unlinkSync(stage)
    if (!published && same(created, info(dest))) {
      // Never recurse or delete an unrelated file placed there during import.
      try { fs.rmdirSync(dest) } catch (error) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
      }
    }
  }
  return file
}

module.exports = { portable, directory, folders, readDirect, readLinkedEntry, readLocked, installManifest, info, local,
  selection, separateProject, pathOrder }
