'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { directory, local, info, readDirect, separateProject } = require('../packages/files.cjs')
const { identity } = require('../packages/tree.cjs')
const { githubSource } = require('../packages/identity.cjs')

const windows = process.platform === 'win32'
const custom = 'This checkout needs a manual update. Check the Git settings, origin and branch.'
const changed = 'Local files, the index or the reviewed revision changed. Check the checkout again.'
const busy = 'Finish the current Git operation before reviewing this checkout.'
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
    TMPDIR: scratch, TEMP: scratch, TMP: scratch, XDG_CONFIG_HOME: scratch,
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
    // A translator such as Rosetta for Linux can create empty cache
    // directories before Git starts. A fresh HOME per call keeps those
    // separate from the empty hooks and configuration directory.
    const home = fs.mkdtempSync(path.join(scratch, 'git-home-'))
    const created = directory(home)
    let result
    try {
      result = spawnSync(binary, [...options, ...args], { cwd,
        env: { ...env, HOME: home, GIT_CEILING_DIRECTORIES: path.dirname(cwd) }, input, windowsHide: true,
        stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], timeout: 45000, maxBuffer })
    } finally {
      directory(scratch, isolated)
      directory(home, created)
      const cache = path.join(home, '.cache')
      if (info(cache)) {
        directory(cache)
        const translator = path.join(cache, 'rosetta')
        if (info(translator)) {
          directory(translator)
          fs.rmdirSync(translator)
        }
        fs.rmdirSync(cache)
      }
      fs.rmdirSync(home)
      check(!fs.readdirSync(scratch).length)
    }
    check(result.status === 0 && !result.signal && !result.error && result.stderr.length === 0,
      'Git could not verify this checkout. Keep all files and review it manually.')
    return result.stdout
  }
  return { root, run, line: args => one(run(args)), keys: file => text(run([
    'config', '--file', file, '--no-includes', '--null', '--name-only', '--list'
  ], 65536, scratch)).split('\0').slice(0, -1) }
}

function verifyRoot(git) {
  const { root } = git
  const dot = metadata(root)
  const config = path.join(dot, 'config')
  const original = readDirect(config, 65536)
  const keys = git.keys(config)
  for (const key of keys) {
    check(basic.has(key) || /^remote\.[A-Za-z0-9._-]+\.(url|pushurl|fetch|tagopt|prune)$/.test(key) ||
      /^branch\.[A-Za-z0-9._/+-]+\.(remote|merge|pushremote|rebase|description|vscode-merge-base|gh-merge-base)$/.test(key))
  }
  check(git.line(['rev-parse', '--is-inside-work-tree']) === 'true' &&
    git.line(['rev-parse', '--is-bare-repository']) === 'false' &&
    path.normalize(git.line(['rev-parse', '--show-toplevel'])).normalize() === root.normalize() &&
    path.normalize(git.line(['rev-parse', '--absolute-git-dir'])).normalize() === dot.normalize())
  check(readDirect(config, 65536).equals(original), changed)
  return createHash('sha256').update(original).digest('hex')
}

function configuration(git, root, branch, expected) {
  check(git.root === root)
  const hash = verifyRoot(git)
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
  check(git.line(['symbolic-ref', '--quiet', 'HEAD']) === 'refs/heads/' + branch &&
    git.line(['rev-parse', '--symbolic-full-name', '@{upstream}']) === 'refs/remotes/origin/' + branch)
  check(createHash('sha256').update(readDirect(path.join(root, '.git', 'config'), 65536)).digest('hex') === hash, changed)
  return hash
}

module.exports = { client, verifyRoot, configuration, text, check, changed }
