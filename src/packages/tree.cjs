'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('./xml.cjs')
const { directory, info, local, portable, readLinkedEntry } = require('./files.cjs')

const MiB = 1024 ** 2
const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
const invalid = 'Check the package for links, nonportable names or conflicting files.'
const changed = 'Package changed during review.'
const oversized = 'Use up to 30,000 entries, 512 MiB per file and 2 GiB per package.'

function identity(stat) {
  check(stat && !stat.isSymbolicLink(), invalid)
  return [stat.dev, stat.ino, stat.mode, stat.size, stat.nlink, stat.ctimeNs, stat.mtimeNs].join(':')
}

function checkActive(poll) {
  check(!poll?.(), 'Package check canceled')
}

// Read through the same checked descriptor until EOF. Reuse one block
// across files so verification stays bounded even for large local games.
function checksum(file, stat, stamp, block, poll, { copy, relative, treeHash } = {}) {
  check(stat.isFile() && stat.nlink === 1n && stat.size >= 0n && stat.size <= 512n * 1024n ** 2n, invalid)
  const hash = createHash('sha256')
  const fd = fs.openSync(file, flags)
  let target
  try {
    check(identity(fs.fstatSync(fd, { bigint: true })) === stamp, changed)
    target = copy?.open(relative)
    for (let left = Number(stat.size); left;) {
      checkActive(poll)
      const n = fs.readSync(fd, block, 0, Math.min(left, MiB), null)
      check(n > 0, changed)
      const bytes = block.subarray(0, n)
      hash.update(bytes)
      treeHash?.update(bytes)
      target?.write(bytes)
      left -= n
    }
    check(fs.readSync(fd, block, 0, 1, null) === 0 &&
      identity(fs.fstatSync(fd, { bigint: true })) === stamp, changed)
  } finally {
    try { fs.closeSync(fd) } finally { target?.close() }
  }
  check(identity(info(file)) === stamp, changed)
  return hash.digest('hex')
}

// A directory can keep its size, link count and timestamps after gaining
// a file. Compare exact names, including hidden entries, without loading
// an unexpectedly large directory. The activation manifest may live
// outside this directory until the final link.
function membership(folder, stamp, names, poll) {
  const remaining = new Set(names)
  check(remaining.size === names.length && identity(directory(folder)) === stamp, changed)
  const stream = fs.opendirSync(folder, { encoding: 'buffer' })
  try {
    for (let item; (item = stream.readSync());) {
      checkActive(poll)
      const name = item.name.toString('utf8')
      check(Buffer.from(name).equals(item.name) && remaining.delete(name), changed)
    }
  } finally { stream.closeSync() }
  check(remaining.size === 0 && identity(directory(folder)) === stamp, changed)
}

function recheck(records, poll) {
  const folders = []
  let block
  for (const [file, stamp, expected] of records) {
    checkActive(poll)
    const stat = typeof expected === 'string' ? local(file) : info(file)
    check(identity(stat) === stamp, changed)
    if (Array.isArray(expected)) folders.push([file, stamp, expected])
    else if (expected !== undefined) {
      block ??= Buffer.allocUnsafe(MiB)
      check(checksum(file, stat, stamp, block, poll) === expected, changed)
    }
  }
  for (const [folder, stamp, names] of folders) membership(folder, stamp, names, poll)
}

// Pinned Mac LocalShopInstall.PackageTree hashes type, normalized path,
// size and actual bytes in sorted depth-first order. Empty files and
// directories matter. Hidden working files never enter a staged copy.
function tree(folder, options = {}) {
  return scan(folder, options)
}

// Keep this special case out of ordinary copy, review and launch paths.
// Replace just the root entry in the digest with bytes from a verified pair.
function linkedTree(folder, staged) {
  const entry = path.join(folder, 'cartridge.xml')
  const bytes = readLinkedEntry(entry, staged, 8 * MiB)
  const result = scan(folder, { strict: true }, bytes)
  check(readLinkedEntry(entry, staged, 8 * MiB).equals(bytes), changed)
  return result.digest
}

function scan(folder, { strict = false, copy, manifest, canceled, byteLimit = 2048 * MiB }, linked) {
  const hash = createHash('sha256')
  const records = []
  const block = Buffer.allocUnsafe(MiB)
  let remaining = 30000, size = 0, count = 0
  function poll() { check(!canceled?.(), 'Package check canceled') }

  function names(dir, prefix) {
    const list = [], children = [], seen = new Set()
    const stamp = identity(directory(dir))
    records.push([dir, stamp, children])
    const stream = fs.opendirSync(dir, { encoding: 'buffer' })
    function add(leaf, file) {
      poll()
      check(--remaining >= 0, oversized)
      if (leaf.startsWith('.')) {
        check(!strict, invalid)
        return
      }
      const name = leaf.normalize()
      const key = name.toLowerCase()
      const relative = prefix + name
      check(portable(name) && !seen.has(key) && Buffer.byteLength(relative) <= 1024 &&
        relative.split('/').length <= 64, invalid)
      seen.add(key)
      list.push({ name, relative, file, order: Buffer.from(name) })
    }
    try {
      for (let entry; (entry = stream.readSync());) {
        const leaf = entry.name.toString('utf8')
        check(Buffer.from(leaf).equals(entry.name), invalid)
        children.push(leaf)
        add(leaf, path.join(dir, leaf))
      }
      // The manifest stays outside the inactive game directory until the
      // final no-overwrite link. Verify the exact tree it would complete.
      if (!prefix && manifest) add('cartridge.xml', manifest)
    } finally { stream.closeSync() }
    check(stamp === identity(directory(dir)), changed)
    return list.sort((a, b) => Buffer.compare(a.order, b.order))
  }

  function read(file, relative, stat) {
    const pair = linked && relative === 'cartridge.xml'
    check(stat.isFile() && stat.nlink === (pair ? 2n : 1n), invalid)
    check(stat.size >= 0n && stat.size <= 512n * 1024n ** 2n && size + Number(stat.size) <= 2048 * MiB, oversized)
    check(size + Number(stat.size) <= byteLimit, changed)
    const stamp = identity(stat)
    size += Number(stat.size)
    count++
    hash.update('F' + stat.size + '\0' + relative + '\0')
    if (pair) {
      check(BigInt(linked.length) === stat.size, changed)
      hash.update(linked)
      records.push([file, stamp])
      return
    }
    const digest = checksum(file, stat, stamp, block, canceled, { copy, relative, treeHash: hash })
    records.push([file, stamp, digest])
  }

  function visit(dir, prefix) {
    poll()
    for (const { file, relative } of names(dir, prefix)) {
      poll()
      const stat = local(file)
      if (stat.isDirectory()) {
        hash.update('D\0' + relative + '\0')
        copy?.mkdir(relative)
        visit(file, relative + '/')
      } else read(file, relative, stat)
    }
  }
  visit(folder, '')
  directory(folder)
  recheck(records, canceled)
  poll()
  return { digest: hash.digest('hex'), count, size, records }
}

module.exports = { tree, linkedTree, identity, recheck }
