'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { client, configuration, text, check, changed } = require('./local-git.cjs')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, local, info } = require('../packages/files.cjs')
const { identity } = require('../packages/tree.cjs')
const { readGame } = require('../packages/cartridge.cjs')
const { projectPath, projectLimit } = require('../packages/project.cjs')
const { githubSource } = require('../packages/identity.cjs')
const { validCommit, validBranch } = require('./history.cjs')
const { checkoutTree, verifyIndex } = require('./checkout-tree.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { compatible } = require('./check.cjs')
const { offers } = require('./resolver.cjs')
const { version } = require('../../package.json')

const reviewed = new WeakMap()
const windows = process.platform === 'win32'
const MiB = 1024 ** 2
const collision = 'The update would overlap a local file or directory.'

function indexAt(git, kind, commit) {
  const sha = git.line(['rev-parse', '--verify', commit + '^{tree}'])
  const bytes = git.run(['ls-tree', '-r', '-t', '-l', '-z', commit], 16 * MiB)
  return { sha, files: checkoutTree(sha, bytes, kind) }
}

function readBlob(git, file, limit) {
  check(file && file.size > 0 && file.size <= limit, 'Check the declared files in the selected revision.')
  const data = git.run(['cat-file', 'blob', file.sha], file.size)
  check(data.length === file.size &&
    createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex') === file.sha)
  return data
}

function declaration(git, files, kind, candidate = false) {
  const manifest = manifestFor(kind)
  const bytes = readBlob(git, files.get(manifest), limitFor(kind))
  const release = releaseInfo(kind, bytes)
  // The current working tree cannot stand in for the proposed commit.
  // Check required pages and art from the exact candidate blobs. An old
  // copy with a missing page can still receive a repair.
  if (candidate && kind === 'game') {
    let total = bytes.length
    const game = readGame({ has: name => files.has(name), get(name, maximum) {
      if (name === manifest) return bytes
      projectPath(name)
      const data = readBlob(git, files.get(name), projectLimit(total, maximum))
      total += data.length
      return data
    } })
    check(game.id === release.id && game.manifest === release.digest)
  }
  return release
}

// Check actual bytes even if Git has cached that a path is clean. Do not
// apply filters or transforms. Refuse a changed file mode on Unix.
function fileMatches(file, entry, buffer) {
  const stat = local(file)
  check(stat.isFile() && stat.nlink === 1n && stat.size === BigInt(entry.size) &&
    (windows || !!(stat.mode & 0o100n) === (entry.mode === '100755')), changed)
  const original = identity(stat)
  const digest = createHash('sha1').update('blob ' + entry.size + '\0')
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0))
  try {
    check(identity(fs.fstatSync(fd, { bigint: true })) === original, changed)
    for (let left = entry.size; left;) {
      const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, left))
      check(count > 0, changed)
      digest.update(buffer.subarray(0, count))
      left -= count
    }
    check(identity(fs.fstatSync(fd, { bigint: true })) === original, changed)
  } finally { fs.closeSync(fd) }
  check(identity(local(file)) === original && digest.digest('hex') === entry.sha, changed)
}

function paths(files) {
  const names = new Map()
  for (const name of files.keys()) {
    let prefix = ''
    for (const part of name.split('/')) {
      prefix += (prefix ? '/' : '') + part
      names.set(prefix.normalize().toLowerCase(), prefix)
    }
  }
  return names
}

function working(root, current, target) {
  const buffer = Buffer.allocUnsafe(MiB)
  const inspected = new Set()
  function attributes(dir) {
    if (inspected.has(dir)) return
    directory(dir)
    check(!info(path.join(dir, '.gitattributes')) && !info(path.join(dir, '.gitmodules')))
    inspected.add(dir)
    if (dir !== root) attributes(path.dirname(dir))
  }
  for (const [name, entry] of current) {
    const file = path.join(root, name)
    attributes(path.dirname(file))
    fileMatches(file, entry, buffer)
  }
  const tracked = paths(current), desired = paths(target)
  const parents = new Map()
  let remaining = 100000
  function children(dir) {
    if (parents.has(dir)) return parents.get(dir)
    attributes(dir)
    const list = new Set()
    const stream = fs.opendirSync(dir)
    try {
      for (let item; (item = stream.readSync());) {
        check(--remaining >= 0, collision)
        list.add(item.name.normalize().toLowerCase())
      }
    } finally { stream.closeSync() }
    parents.set(dir, list)
    return list
  }
  for (const [key, name] of desired) {
    const old = tracked.get(key)
    if (old) {
      check(old === name && current.has(name) === target.has(name), collision)
      continue
    }
    const parent = path.posix.dirname(name)
    if (parent !== '.' && !tracked.has(parent.normalize().toLowerCase())) continue
    const dir = parent === '.' ? root : path.join(root, parent)
    check(!children(dir).has(path.posix.basename(key)) && !info(path.join(root, name)), collision)
  }
}

function clean(git, before, after) {
  check(!git.run(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none'], MiB).length, changed)
  verifyIndex(before.files, git.run(['ls-files', '--stage', '-v', '-z'], 16 * MiB))
  working(git.root, before.files, after.files)
}

function inspect(git, selection) {
  const { source, branch, commit, next, kind } = selection
  check(validBranch(branch) && validCommit(commit) && validCommit(next) && commit !== next)
  const expected = githubSource(source)
  check(expected.url === source)
  const config = configuration(git, git.root, branch, expected)
  check(git.line(['rev-parse', '--verify', 'HEAD^{commit}']) === commit &&
    git.line(['rev-parse', '--verify', '@{upstream}^{commit}']) === next, changed)
  git.run(['merge-base', '--is-ancestor', commit, next])
  const before = indexAt(git, kind, commit)
  const after = indexAt(git, kind, next)
  clean(git, before, after)
  let from, to
  if (kind === 'game' || kind === 'controller') {
    from = declaration(git, before.files, kind)
    to = declaration(git, after.files, kind, true)
    check(from.id === to.id)
  }
  return Object.freeze({ ...selection, config, fromTree: before.sha, toTree: after.sha, from, to })
}

function reviewCheckout(options, { source, branch, commit, next, kind }) {
  const git = client(options)
  const selection = Object.freeze({ source, branch, commit, next, kind })
  const review = inspect(git, selection)
  reviewed.set(review, { git, selection, dot: directory(path.join(git.root, '.git')) })
  return review
}

// Verify both branch tips in the transaction that writes the recovery
// references. Preserve a permanent reference to each original commit.
function savePrevious(git, { branch, commit, next }) {
  const previous = 'refs/teleos/previous'
  const recovery = 'refs/teleos/recovery/' + commit
  const existing = new Map()
  const output = text(git.run(['for-each-ref', '--format=%(refname) %(objecttype) %(objectname) %(symref)',
    previous, recovery]))
  for (const row of output.split('\n').filter(Boolean)) {
    const [name, kind, sha, symbolic] = row.split(' ')
    check((name === previous || name === recovery) && kind === 'commit' && validCommit(sha) && symbolic === '')
    if (name === previous) git.run(['merge-base', '--is-ancestor', sha, commit])
    else check(sha === commit)
    existing.set(name, sha)
  }
  // Git treats HEAD and its branch as a single transaction target.
  // inspect() checks the symbolic name on both sides of this write.
  const transaction = [
    'start',
    'verify refs/heads/' + branch + ' ' + commit,
    'verify refs/remotes/origin/' + branch + ' ' + next,
    'update ' + previous + ' ' + commit + ' ' + (existing.get(previous) || '0'.repeat(40)),
    (existing.has(recovery) ? 'verify ' : 'create ') + recovery + ' ' + commit,
    'prepare', 'commit', ''
  ].join('\n')
  git.run(['update-ref', '--no-deref', '--stdin'], 65536, git.root, transaction)
  check(git.line(['rev-parse', '--verify', previous]) === commit &&
    git.line(['rev-parse', '--verify', recovery]) === commit, changed)
  return recovery
}

// This is only the final local Git step. The host must separately verify
// the remote and package and obtain fresh consent for the exact review.
// No branch fetch, install scripts, system activation or automatic reset.
function advanceCheckout(review, { channels, active, confirm }) {
  const pending = reviewed.get(review)
  check(pending && reviewed.delete(review), changed)
  const { git, dot, selection } = pending
  const { from, to, source, kind, branch, commit, next } = review
  check(from && to && from.network === 'offline' && to.network === 'offline' && compatible(version, to.minimum) &&
    from.policy !== 'release' && to.policy !== 'release' && offers({ ...from, commit }, { ...to, commit: next }))
  function current() {
    check(active() === true, changed)
    directory(path.join(git.root, '.git'), dot)
    check(channels.checkout(git.root) === 'direct', 'Use the original shop and receipt for a pinned checkout.')
    check(isDeepStrictEqual(inspect(git, selection), review), changed)
  }
  current()
  check(confirm(review) === true, changed)
  current()
  const recovery = savePrevious(git, selection)
  current()
  git.run(['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '--no-edit', '--quiet',
    '--no-stat', '--no-gpg-sign', '--no-verify-signatures', next])
  directory(path.join(git.root, '.git'), dot)
  check(configuration(git, git.root, branch, githubSource(source)) === review.config &&
    channels.checkout(git.root) === 'direct' && git.line(['rev-parse', '--verify', 'HEAD^{commit}']) === next &&
    git.line(['rev-parse', '--verify', '@{upstream}^{commit}']) === next &&
    git.line(['rev-parse', '--verify', recovery]) === commit, changed)
  const installed = indexAt(git, kind, next)
  check(installed.sha === review.toTree, changed)
  clean(git, installed, installed)
  return Object.freeze({ commit: next, previous: commit, recovery })
}

module.exports = { reviewCheckout, advanceCheckout }
