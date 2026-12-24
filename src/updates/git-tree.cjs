'use strict'
const { createHash } = require('node:crypto')
const { mediaPath } = require('../packages/listing.cjs')
const { validCommit } = require('./history.cjs')

const MiB = 1024 ** 2
const aliases = name => name.normalize().toLowerCase()
const modes = new Map([['040000', 'tree'], ['100644', 'blob'], ['100755', 'blob'],
  ['120000', 'blob'], ['160000', 'commit']])
const regular = entry => entry?.mode === '100644' || entry?.mode === '100755'
function check(ok) {
  if (!ok) throw new Error('The public repository tree or file could not be verified')
}

// Git's object format identifies an exact byte sequence within a selected
// commit. Source identity, branch and approval are verified separately.
function objectID(kind, bytes) {
  return createHash('sha1').update(kind + ' ' + bytes.length + '\0').update(bytes).digest('hex')
}

function treeID(children) {
  const rows = children.map(({ path, mode, sha }) => {
    const name = path.slice(path.lastIndexOf('/') + 1)
    return {
      order: Buffer.from(name + (mode === '040000' ? '/' : '')),
      value: Buffer.concat([Buffer.from((mode === '040000' ? '40000' : mode) + ' ' + name + '\0'),
        Buffer.from(sha, 'hex')])
    }
  })
  rows.sort((a, b) => Buffer.compare(a.order, b.order))
  return objectID('tree', Buffer.concat(rows.map(row => row.value)))
}

function entryFrom(row) {
  const { path, mode, type, size, sha } = row
  check(typeof path === 'string' && path.length && Buffer.byteLength(path) <= 1024 &&
    path.isWellFormed() && !path.includes('\0') && validCommit(sha) && modes.has(mode) && type === modes.get(mode))
  const parts = path.split('/')
  check(parts.length <= 64 && parts.every(p => p && !['.', '..', '.git'].includes(aliases(p)) &&
    Buffer.byteLength(p) <= 255))
  if (type === 'blob') check(Number.isSafeInteger(size) && size >= 0)
  return Object.freeze({ path, mode, type, size, sha })
}

// Build the complete index before accepting a path. Require a real Git
// tree for every parent with its exact spelling, including on Windows.
function gitTree(root, result, shop = false) {
  check(validCommit(root) && result?.sha === root && result.truncated === false &&
    Array.isArray(result.tree) && result.tree.length <= (shop ? 4096 : 30000))
  const entries = new Map(), used = new Set(), directories = new Map([['', []]])
  let remaining = 64 * MiB
  for (const row of result.tree) {
    const item = entryFrom(row)
    const key = aliases(item.path)
    check(!used.has(key))
    used.add(key)
    entries.set(item.path, item)
    if (item.type === 'tree') directories.set(item.path, [])
    else if (shop) {
      check(regular(item) && item.size <= 16 * MiB && item.size <= remaining)
      remaining -= item.size
    }
  }
  for (const item of entries.values()) {
    const parent = item.path.substring(0, item.path.lastIndexOf('/'))
    check(directories.has(parent))
    directories.get(parent).push(item)
  }
  for (const [path, children] of directories) {
    check(treeID(children) === (path ? entries.get(path).sha : root))
  }

  function file(name, limit = 12 * MiB) {
    const item = entries.get(mediaPath(name))
    check(regular(item) && Number.isSafeInteger(limit) && item.size > 0 && item.size <= Math.min(limit, 12 * MiB))
    return item
  }
  if (shop) file('TeleOS-Shop.xml', 256 * 1024)
  return Object.freeze({ root, file,
    entries: () => Array.from(entries.values()),
    verify(name, data, limit) {
      const { sha, size } = file(name, limit)
      check(Buffer.isBuffer(data) && data.length === size && objectID('blob', data) === sha)
      return data
    }
  })
}

module.exports = { gitTree }
