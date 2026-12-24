'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { directory, info, portable, readDirect, readLocked, separateProject } = require('./files.cjs')
const { tree, identity, recheck } = require('./tree.cjs')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const manifest = 'cartridge.xml'
const node = ({ dev, ino }) => ({ dev, ino })
const same = (a, b) => a && b && a.ino === b.ino && a.dev === b.dev

function reserve(root, name, expected, entryName = manifest) {
  check(portable(name))
  const parent = node(directory(root, expected))
  const target = path.join(root, name)
  check(!info(target), 'The game folder already exists')
  const stage = { root, target, entryName, folders: new Map([[root, parent]]), owned: new Map(), published: false,
    staged: path.join(root, '.manifest-' + randomUUID()) }
  make(stage, target)
  return stage
}

function requireFolder(stage, parent) {
  directory(parent, stage.folders.get(parent))
  for (let folder = parent; ; folder = path.dirname(folder)) {
    const stat = info(folder)
    check(stat?.isDirectory() && same(stage.folders.get(folder), stat))
    if (folder === stage.root) return
  }
}

function make(stage, folder) {
  requireFolder(stage, path.dirname(folder))
  fs.mkdirSync(folder, { mode: 0o700 })
  stage.folders.set(folder, node(directory(folder)))
}

function writer(stage) {
  const destination = name => path.join(stage.target, ...name.split('/'))
  return {
    mkdir(name) { make(stage, destination(name)) },
    open(name) {
      const file = name === stage.entryName ? stage.staged : destination(name)
      requireFolder(stage, path.dirname(file))
      const fd = fs.openSync(file, 'wx', 0o600)
      const hash = createHash('sha256')
      let total = 0
      return {
        write(bytes) {
          try {
            fs.writeFileSync(fd, bytes)
            hash.update(bytes)
            total += bytes.length
          } catch (error) {
            // A short write may leave a prefix. Reclaim only those bytes.
            const end = Number(fs.fstatSync(fd, { bigint: true }).size)
            if (end >= total && end <= total + bytes.length) {
              hash.update(bytes.subarray(0, end - total))
              total = end
            }
            throw error
          }
        },
        close() {
          let stat
          try {
            stat = fs.fstatSync(fd, { bigint: true })
            fs.fsyncSync(fd)
          } finally {
            fs.closeSync(fd)
            // Some filesystems finish updating timestamps on close.
            const saved = info(file)
            check(same(stat, saved) && saved.size === BigInt(total) && saved.nlink === 1n)
            stage.owned.set(file, { node: node(saved), stamp: identity(saved), digest: hash.digest('hex') })
          }
        }
      }
    }
  }
}

// No recursive removal. An edit, a different inode or a changed ancestor
// invalidates ownership. Keep every unrecognized file for the player.
function discard(stage) {
  if (!stage || stage.published || stage.retained) return
  const block = Buffer.allocUnsafe(1024 ** 2)
  for (const [file, record] of stage.owned) {
    try {
      requireFolder(stage, path.dirname(file))
      const stat = info(file)
      if (record.stamp !== identity(stat)) continue
      const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0))
      const hash = createHash('sha256')
      try {
        check(record.stamp === identity(fs.fstatSync(fd, { bigint: true })))
        for (let left = Number(stat.size); left;) {
          const n = fs.readSync(fd, block, 0, Math.min(block.length, left), null)
          check(n > 0)
          hash.update(block.subarray(0, n))
          left -= n
        }
      } finally { fs.closeSync(fd) }
      requireFolder(stage, path.dirname(file))
      if (record.digest === hash.digest('hex') && record.stamp === identity(info(file))) fs.unlinkSync(file)
    } catch { /* Preserve the file on any uncertainty. */ }
  }
  for (const folder of [...stage.folders.keys()].reverse()) {
    if (folder === stage.root) continue
    try {
      requireFolder(stage, folder)
      fs.rmdirSync(folder)
    } catch { /* Changed or nonempty folders stay intact. */ }
  }
}

// Stream the entire shop project, including notices and empty directories.
// Re-read the inactive copy with its prospective activation manifest.
// The stage consists of plain host-owned records suitable for worker IPC.
function stageGame(source, root, name, expected, origin, canceled) {
  separateProject(source, root)
  const stage = reserve(root, name, origin)
  try {
    const original = tree(source, { copy: writer(stage), canceled })
    check(original.digest === expected, 'The local package changed')
    const copy = tree(stage.target, { strict: true, manifest: stage.staged, canceled })
    check(copy.digest === expected, 'Staged files changed')
    stage.source = source
    stage.records = [...original.records, ...copy.records]
    return stage
  } catch (error) {
    discard(stage)
    throw error
  }
}

// The manifest is the last write. Never rename over an existing destination.
function publish(stage, verify, beforeLink) {
  check(!stage.published)
  try {
    check(verify() === true, 'Installation canceled')
    requireFolder(stage, stage.target)
    if (stage.source) directory(stage.source)
    if (stage.records) recheck(stage.records)
    for (const [file, record] of stage.owned) check(record.stamp === identity(info(file)), 'Staged package changed')
    if (stage.pending) {
      if (stage.entryName === manifest) readLocked(stage.target, stage.pending)
      else check(!fs.readdirSync(stage.target).length, 'Staged mapping changed')
    }
    const entry = stage.owned.get(stage.staged)
    check(entry && digest(readDirect(stage.staged, 8 * 1024 ** 2)) === entry.digest, 'Staged manifest changed')
    requireFolder(stage, stage.target)
    check(stage.entryName === manifest || stage.entryName === 'Controller.xml')
    const target = path.join(stage.target, stage.entryName)
    beforeLink?.()
    requireFolder(stage, stage.target)
    check(entry.stamp === identity(info(stage.staged)), 'Staged manifest changed')
    fs.linkSync(stage.staged, target)
    stage.published = true
    requireFolder(stage, stage.target)
    check(same(entry.node, info(stage.staged)) && same(entry.node, info(target)))
    fs.unlinkSync(stage.staged)
    return stage.target
  } finally {
    if (!stage.published) discard(stage)
  }
}

// Only a new, empty private folder may be marked. Keep the manifest
// separate until all files, the channel and the receipt are ready.
function beginExport(root, name, entry, mark) {
  check(entry === manifest || entry === 'Controller.xml')
  const stage = reserve(root, name, undefined, entry)
  try {
    mark?.(stage.target)
    requireFolder(stage, stage.target)
    check(!fs.readdirSync(stage.target).length)
    return stage
  } catch (error) {
    discard(stage)
    throw error
  }
}

function fillExport(stage, files, expected, canceled) {
  const { root, entryName: entry } = stage
  check(files.size === Object.keys(expected).length && files.has(entry) &&
    (entry === manifest ? files.size > 1 : entry === 'Controller.xml' && files.size === 1))
  const pending = Object.create(null)
  let budget = 64 * 1024 ** 2
  for (const [key, bytes] of files) {
    check(!canceled?.() && key.split('/').every(portable) && Buffer.isBuffer(bytes) && bytes.length && bytes.length <= budget &&
      Object.hasOwn(expected, key) && digest(bytes) === expected[key], 'Incomplete package')
    budget -= bytes.length
    if (key !== entry) pending[key] = expected[key]
  }
  const copy = writer(stage)
  requireFolder(stage, stage.target)
  check(!fs.readdirSync(stage.target).length)
  for (const [key, bytes] of files) {
    check(!canceled?.())
    let parent = stage.target
    for (const part of key.split('/').slice(0, -1)) {
      parent = path.join(parent, part)
      if (!stage.folders.has(parent)) make(stage, parent)
    }
    const output = copy.open(key)
    try { output.write(bytes) } finally { output.close() }
  }
  if (entry === manifest) readLocked(stage.target, pending)
  else check(!fs.readdirSync(stage.target).length)
  stage.pending = pending
  stage.records = [...stage.folders.keys()].filter(key => key !== root)
    .map(key => [key, identity(directory(key, stage.folders.get(key)))])
  return stage
}

function stageExport(root, name, entry, files, expected, mark) {
  const stage = beginExport(root, name, entry, mark)
  try {
    return fillExport(stage, files, expected)
  } catch (error) {
    discard(stage)
    throw error
  }
}

// The built-in example is already captured in memory against a public
// lock. Share publication and cleanup with personal shop installations.
function installGame(root, name, files, expected, verify) {
  check(verify() === true, 'Installation canceled')
  const stage = stageExport(root, name, manifest, files, expected)
  const target = publish(stage, () => {
    check(verify() === true, 'Installation canceled')
    check(stage.owned.get(stage.staged).digest === expected[manifest])
    return true
  })
  readLocked(target, expected)
  return target
}

module.exports = { installGame, stageGame, beginExport, fillExport, stageExport, publish, discard }
