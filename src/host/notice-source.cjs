'use strict'
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { directory, readDirect, info, local } = require('../packages/files.cjs')
const { githubSource } = require('../packages/identity.cjs')
const { validCommit } = require('../updates/history.cjs')
const { origin } = require('../updates/announcement.cjs')
const { ConsoleNotices } = require('../updates/console-notices.cjs')
const { readAnnouncement } = require('../updates/github.cjs')
const { version, teleosBuild } = require('../../package.json')

const execute = promisify(execFile)
const official = githubSource(origin.source).identity
const windows = process.platform === 'win32'
const binary = windows ? 'C:\\Program Files\\Git\\cmd\\git.exe' : '/usr/bin/git'

function check(value) {
  if (!value) throw new Error('Check this copy manually.')
}

// Read-only, asynchronous and local. Never use a game, PATH lookup, shell,
// user's Git environment, network transport, credential helper or pager.
async function inspect(root, args, signal) {
  const { stdout, stderr } = await execute(binary, ['--no-pager',
    '--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false',
    '-c', 'protocol.allow=never', '-c', 'core.hooksPath=' + path.join(root, '.git', 'HEAD'),
    '-c', 'maintenance.auto=false', '-c', 'submodule.recurse=false', '-c', 'core.untrackedCache=false', ...args], {
    cwd: root, signal, timeout: 4000, maxBuffer: 512 * 1024, windowsHide: true,
    env: { PATH: path.dirname(binary), LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null', GIT_ATTR_NOSYSTEM: '1',
      GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
      GIT_CEILING_DIRECTORIES: path.dirname(root), ...(windows && { SystemRoot: process.env.SystemRoot }) }
  })
  check(!stderr)
  return stdout
}

function verifyConfig(output) {
  check(output.endsWith('\0'))
  const config = new Map()
  for (const entry of output.split('\0').slice(0, -1)) {
    const index = entry.indexOf('\n')
    const key = entry.slice(0, index)
    check(index > 0 && !config.has(key) &&
      /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|autocrlf|symlinks)|remote\.origin\.(?:url|pushurl|fetch|tagopt)|branch\.main\.(?:remote|merge|rebase)|user\.(?:name|email))$/.test(key))
    config.set(key, entry.slice(index + 1))
  }
  const url = config.get('remote.origin.url')
  const push = config.get('remote.origin.pushurl') ?? url
  check([url, push].every(value => typeof value === 'string' && value.trim() === value &&
      githubSource(value, true).identity === official) &&
    config.get('core.repositoryformatversion') === '0' && config.get('core.bare') === 'false' &&
    config.get('branch.main.remote') === 'origin' &&
    config.get('branch.main.merge') === 'refs/heads/main' &&
    ['+refs/heads/*:refs/remotes/origin/*', '+refs/heads/main:refs/remotes/origin/main']
      .includes(config.get('remote.origin.fetch')))
}

// A local main commit, staged edit, fork or alternate build must not
// silently inherit the desktop channel. Return only a local comparison ID.
async function checkout(root, installed, signal) {
  check(local(binary).isFile())
  const origin = directory(root)
  const dot = path.join(root, '.git')
  const metadata = directory(dot)
  for (const name of ['objects', 'refs']) directory(path.join(dot, name))
  for (const name of ['index', 'packed-refs', 'refs/heads/main', 'refs/remotes/origin/main']) {
    const file = path.join(dot, name)
    if (name !== 'index' && !info(file)) continue
    const stat = local(file)
    check(stat.isFile() && stat.nlink === 1n)
  }
  const config = path.join(dot, 'config')
  const bytes = readDirect(config, 65536)
  check(!['commondir', 'config.worktree', 'worktrees', 'modules', 'sequencer', 'BISECT_START', 'shallow',
    'objects/info/alternates', 'objects/info/http-alternates', 'info/grafts',
    'info/attributes', 'info/sparse-checkout', 'refs/replace', 'rebase-apply', 'rebase-merge',
    'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'index.lock'].some(name => info(path.join(dot, name))))
  verifyConfig(await inspect(path.dirname(binary), ['config', '--file', config, '--no-includes', '--null', '--list'], signal))
  const run = (...args) => {
    directory(root, origin)
    directory(dot, metadata)
    check(readDirect(config, 65536).equals(bytes))
    return inspect(root, args, signal)
  }
  const [top, actual, branch, tracking, tail] = (await run('rev-parse', '--show-toplevel', '--absolute-git-dir',
    '--symbolic-full-name', 'HEAD', '@{upstream}')).split('\n')
  check(path.normalize(top).normalize() === root.normalize() && path.normalize(actual).normalize() === dot.normalize() &&
    branch === 'refs/heads/main' && tracking === 'refs/remotes/origin/main' && tail === '')
  const head = async () => {
    check(readDirect(path.join(dot, 'HEAD'), 128).toString() === 'ref: refs/heads/main\n')
    const [commit, upstream, end] = (await run('rev-parse', 'HEAD', '@{upstream}')).split('\n')
    check(validCommit(commit) && commit === upstream && end === '' && readDirect(config, 65536).equals(bytes))
    return commit
  }
  const commit = await head()
  const pkg = JSON.parse(await run('cat-file', 'blob', 'HEAD:package.json'))
  check(pkg.version === installed.version && pkg.teleosBuild === installed.build)
  const files = await run('ls-files', '-v', '-z')
  check(files.endsWith('\0') && files.split('\0').slice(0, -1).every(file => file.startsWith('H ')))
  check(await run('status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none') === '')
  check(await head() === commit)
  return commit
}

// openHome has already verified the catalog and the hash-addressed
// build directory. Relocated packages and custom builds are manual.
function sourceRoot(appDir, target, home) {
  if (!home.officialBundle || !/^[a-f0-9]{16}$/.test(home.buildID)) return
  const root = path.resolve(appDir, '../../..')
  if (appDir === path.join(root, 'out', target + '-' + home.buildID, 'app')) return root
}

// A standalone desktop can also manage games and controller packages.
// Only Boot's session marker selects the separate image update policy.
function desktopNotices({ appDir, target, home, storage, distribution, smoke, online }, env = process.env) {
  if (env.TELEOS_BOOT_SESSION === '1') return
  const installed = { target, version, build: teleosBuild }
  const root = !distribution && !home.profilePreview && !smoke && sourceRoot(appDir, target, home)
  return new ConsoleNotices({
    ...installed, storage: storage.notices, eligible: !!root,
    identify: signal => checkout(root, installed, signal),
    online: () => env.TELEOS_OFFLINE !== '1' && online(), read: readAnnouncement
  })
}

module.exports = { checkout, sourceRoot, desktopNotices }
