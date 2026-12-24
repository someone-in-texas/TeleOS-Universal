'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, local, info, readDirect, separateProject } = require('../packages/files.cjs')
const { identity } = require('../packages/tree.cjs')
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
const custom = 'This checkout needs a manual update. Check the Git settings, origin and branch.'
const changed = 'Local files, the index or the reviewed revision changed. Check the checkout again.'
const busy = 'Finish the current Git operation before reviewing this checkout.'
const collision = 'The update would overlap a local file or directory.'
const basic = new Set([
  'core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates',
  'core.ignorecase', 'core.precomposeunicode', 'core.autocrlf', 'core.safecrlf', 'core.symlinks',
  'user.name', 'user.email', 'user.signingkey', 'commit.gpgsign', 'tag.gpgsign', 'pull.rebase', 'pull.ff',
  'push.default', 'push.autosetupremote', 'fetch.prune', 'rebase.autostash'
])
const blocked = new Set([
  'objects/info/alternates', 'objects/info/http-alternates', 'commondir', 'config.worktree', 'worktrees',
  'info/grafts', 'info/attributes', 'info/sparse-checkout', 'shallow', 'modules', 'refs/replace',
  'rebase-apply', 'rebase-merge', 'sequencer', 'merge_head', 'cherry_pick_head', 'revert_head', 'bisect_start'
])

function check(value, message = custom) {
  if (!value) throw new Error(message)
}

// Inspect before Git discovers a repository. Reject linked common storage,
// partial and sparse checkouts, inherited object sources and in-flight work.
function metadata(root) {
  const dot = path.join(root, '.git')
  const parent = directory(dot)
  let remaining = 100000
  function walk(dir, prefix, depth) {
    check(depth < 64)
    const stream = fs.opendirSync(dir)
    try {
      for (let item; (item = stream.readSync());) {
        const name = prefix + item.name.toLowerCase()
        check(--remaining >= 0 && !blocked.has(name) && !name.endsWith('.lock') && !name.endsWith('.promisor'), busy)
        const file = path.join(dir, item.name)
        const stat = info(file)
        check(stat && stat.dev === parent.dev && !stat.isSymbolicLink())
        if (stat.isDirectory()) walk(file, name + '/', depth + 1)
        else check(stat.isFile() && stat.nlink === 1n)
      }
    } finally { stream.closeSync() }
  }
  walk(dot, '', 0)
  for (const sub of ['refs', 'objects']) directory(path.join(dot, sub))
  directory(dot, parent)
  return dot
}

function text(data) {
  const value = data.toString()
  check(data.equals(Buffer.from(value)))
  return value
}

function one(data) {
  const result = text(data)
  check(/^[^\r\n\0]+\n$/.test(result))
  return result.slice(0, -1)
}

// Only a trusted host can supply the Git executable and scratch location.
// No inherited Git configuration, credential helpers, pager, hooks, network
// transports or output from Git are passed through to a player or renderer.
function client({ binary, root, scratch }) {
  check(local(binary).isFile() && path.basename(binary).toLowerCase() === (windows ? 'git.exe' : 'git'))
  const tool = identity(info(binary))
  const origin = directory(root)
  const isolated = directory(scratch)
  separateProject(scratch, root)
  separateProject(binary, root)
  const env = {
    HOME: scratch, TMPDIR: scratch, TEMP: scratch, TMP: scratch, XDG_CONFIG_HOME: scratch,
    PATH: path.dirname(binary), LC_ALL: 'C', GIT_CONFIG_GLOBAL: path.join(scratch, 'empty'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1',
    GIT_COMMITTER_NAME: 'TeleOS Universal', GIT_COMMITTER_EMAIL: 'universal@localhost'
  }
  if (windows) env.SystemRoot = process.env.SystemRoot
  const options = ['--no-pager', '--no-lazy-fetch', '--no-replace-objects',
    ...['core.hooksPath=' + path.join(scratch, 'disabled'), 'core.fsmonitor=false', 'credential.helper=',
      'protocol.allow=never', 'submodule.recurse=false', 'core.protectHFS=true', 'core.protectNTFS=true',
      'gc.auto=0', 'maintenance.auto=false', 'core.autocrlf=false', 'core.untrackedCache=false',
      'core.filemode=' + !windows].flatMap(value => ['-c', value])]
  function run(args, maxBuffer = 65536, cwd = root, input) {
    directory(root, origin)
    directory(scratch, isolated)
    check(!fs.readdirSync(scratch).length && identity(local(binary)) === tool)
    env.GIT_CEILING_DIRECTORIES = path.dirname(cwd)
    const result = spawnSync(binary, [...options, ...args], { cwd, env, input, windowsHide: true,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], timeout: 45000, maxBuffer })
    check(result.status === 0 && !result.signal && !result.error && result.stderr.length === 0,
      'Git could not verify this checkout. Keep all files and review it manually.')
    return result.stdout
  }
  return { root, run, line: args => one(run(args)), keys: file => text(run([
    'config', '--file', file, '--no-includes', '--null', '--name-only', '--list'
  ], 65536, scratch)).split('\0').slice(0, -1) }
}

function configuration(git, root, branch, expected) {
  const dot = metadata(root)
  const config = path.join(dot, 'config')
  const original = readDirect(config, 65536)
  const keys = git.keys(config)
  for (const key of keys) {
    check(basic.has(key) || /^remote\.[A-Za-z0-9._-]+\.(url|pushurl|fetch|tagopt|prune)$/.test(key) ||
      /^branch\.[A-Za-z0-9._/+-]+\.(remote|merge|pushremote|rebase|description|vscode-merge-base|gh-merge-base)$/.test(key))
  }
  const value = key => git.line(['config', '--local', '--no-includes', '--get-all', key])
  const originalURL = value('remote.origin.url')
  const source = githubSource(originalURL, true)
  check(source.identity === expected.identity && git.line(['remote', 'get-url', '--all', 'origin']) === originalURL)
  const push = git.line(['remote', 'get-url', '--push', '--all', 'origin'])
  check(githubSource(push, true).identity === expected.identity)
  const fetch = value('remote.origin.fetch')
  check(fetch === '+refs/heads/*:refs/remotes/origin/*' ||
    fetch === '+refs/heads/' + branch + ':refs/remotes/origin/' + branch)
  check(value('branch.' + branch + '.remote') === 'origin' &&
    value('branch.' + branch + '.merge') === 'refs/heads/' + branch)
  check(git.line(['rev-parse', '--is-inside-work-tree']) === 'true' &&
    git.line(['rev-parse', '--is-bare-repository']) === 'false' &&
    path.normalize(git.line(['rev-parse', '--show-toplevel'])).normalize() === root.normalize() &&
    path.normalize(git.line(['rev-parse', '--absolute-git-dir'])).normalize() === dot.normalize())
  check(git.line(['symbolic-ref', '--quiet', 'HEAD']) === 'refs/heads/' + branch &&
    git.line(['rev-parse', '--symbolic-full-name', '@{upstream}']) === 'refs/remotes/origin/' + branch)
  check(readDirect(config, 65536).equals(original), changed)
  return createHash('sha256').update(original).digest('hex')
}

function indexAt(git, kind, commit) {
  const sha = git.line(['rev-parse', '--verify', commit + '^{tree}'])
  const bytes = git.run(['ls-tree', '-r', '-t', '-l', '-z', commit], 16 * MiB)
  return { sha, files: checkoutTree(sha, bytes, kind) }
}

function declaration(git, files, kind) {
  const file = files.get(manifestFor(kind))
  check(file.size <= limitFor(kind))
  const data = git.run(['cat-file', 'blob', file.sha], limitFor(kind))
  check(data.length === file.size &&
    createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex') === file.sha)
  return releaseInfo(kind, data)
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
    to = declaration(git, after.files, kind)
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
