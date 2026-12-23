'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { randomUUID } = require('node:crypto')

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
  const root = path.parse(file).root
  let part = root
  for (const name of file.slice(root.length).split(path.sep)) {
    part = path.join(part, name)
    const stat = info(part)
    assertDirect(stat && !stat.isSymbolicLink())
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

function readDirect(file, limit) {
  const stat = local(file)
  assertDirect(stat?.isFile() && stat.nlink === 1n && stat.size > 0n && stat.size <= limit)
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
  const fd = fs.openSync(file, flags)
  try {
    function current() {
      const now = fs.fstatSync(fd, { bigint: true })
      assertDirect(same(stat, now) && now.isFile() && now.nlink === 1n && now.size === stat.size &&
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
    return bytes
  } finally {
    fs.closeSync(fd)
  }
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

module.exports = { portable, directory, readDirect, installManifest, info, local }
