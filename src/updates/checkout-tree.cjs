'use strict'
const { portable } = require('../packages/files.cjs')
const { gitTree } = require('./git-tree.cjs')
const { manifestFor } = require('./manifest.cjs')

const MiB = 1024 ** 2
const localFolders = new Set(['.local', 'mycartridges', 'mycontrollers', 'myphotos', 'myshops',
  'node_modules', 'build', '.build', 'out', 'dist'])
const special = new Set(['.git', '.gitmodules', '.lfsconfig', '.gitattributes'])

function check(ok) {
  if (!ok) throw new Error('Check the tree, file names, sizes and index before updating')
}

// Git's -z output preserves spaces and arbitrary filename bytes. Never
// decode a malformed filename to a different name or follow a path alias.
function records(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 16 * MiB && bytes.at(-1) === 0)
  const lines = []
  for (let i = 0; i < bytes.length;) {
    const end = bytes.indexOf(0, i)
    check(lines.length < 30000 && end > i && end - i < 1200)
    const raw = bytes.subarray(i, end)
    const line = raw.toString()
    check(raw.equals(Buffer.from(line)))
    lines.push(line)
    i = end + 1
  }
  return lines
}

function safeName(name, kind, size, folder) {
  const names = name.split('/')
  for (const part of names) {
    check(!special.has(part.normalize().toLowerCase()) && part !== '.' && part !== '..' &&
      portable(part.replace(/^\./, '_')))
  }
  const first = names[0].normalize().toLowerCase()
  check(!first.startsWith('.teleos-'))
  if (kind !== 'system') return
  if (localFolders.has(first)) check((names.length === 1 && folder) ||
    (names.length === 2 && names[1] === '.gitkeep' && size === 0))
  check(!['settings/contributor.local.conf', 'settings/website.local.conf', 'workspace.local.json'].includes(name.normalize().toLowerCase()))
}

// Require the complete recursive tree including parent directories. The
// parser reconstructs the Git tree IDs independently of ls-tree order.
function checkoutTree(sha, bytes, kind) {
  const manifest = kind === 'system' ? 'package.json' : kind === 'shop' ? 'TeleOS-Shop.xml' : manifestFor(kind)
  let budget = 2048 * MiB
  const tree = records(bytes).map(line => {
    const fields = /^(040000|100644|100755) (tree|blob) ([a-f0-9]{40}) +(-|0|[1-9][0-9]*)\t(.+)$/.exec(line)
    check(fields)
    const [, mode, type, id, length, path] = fields
    const folder = type === 'tree'
    check(folder === (length === '-'))
    const size = folder ? undefined : Number(length)
    if (!folder) {
      check(size <= 512 * MiB && size <= budget)
      budget -= size
    }
    safeName(path, kind, size, folder)
    return { mode, type, sha: id, size, path }
  })
  const index = gitTree(sha, { tree, sha, truncated: false })
  const files = new Map(index.entries().filter(entry => entry.type === 'blob').map(entry => [entry.path, entry]))
  check(files.get(manifest)?.size > 0)
  return files
}

// A normal, merged, tracked file has flag H and stage zero. Reject paths
// hidden with assume-unchanged, sparse entries, intent-to-add and conflicts.
function verifyIndex(files, bytes) {
  const remaining = new Map(files)
  for (const line of records(bytes)) {
    const fields = /^H (100644|100755) ([a-f0-9]{40}) 0\t(.+)$/.exec(line)
    check(fields)
    const [, mode, sha, path] = fields
    const file = remaining.get(path)
    check(remaining.delete(path) && file.mode === mode && file.sha === sha)
  }
  check(remaining.size === 0)
}

module.exports = { checkoutTree, verifyIndex }
