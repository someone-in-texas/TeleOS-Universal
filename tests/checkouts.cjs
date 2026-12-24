'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { reviewCheckout } = require('../src/updates/checkout.cjs')

const [, , binary, ...extra] = process.argv
assert.ok(binary && path.isAbsolute(binary) && !extra.length)
assert.equal(path.basename(binary).toLowerCase(), process.platform === 'win32' ? 'git.exe' : 'git')
const source = 'https://github.com/example/one'
const remote = 'git@github.com:example/one.git'
const tracking = 'refs/remotes/origin/main'
const game = version => '<cartridge schema="1" id="example.one"><title>Test</title>' +
  '<runtime type="web"/><version>' + version + '</version></cartridge>\n'

// Never take a checkout from the command line. Every operation below is
// on a new, disposable repository with no shared objects or real remote.
function fixture(t, change) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'fast-forward-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'One game Å')
  const empty = path.join(base, 'scratch space')
  fs.mkdirSync(root)
  fs.mkdirSync(empty)
  const file = name => path.join(root, name)
  const write = (name, bytes) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true })
    fs.writeFileSync(file(name), bytes)
  }
  const env = {
    HOME: base, XDG_CONFIG_HOME: base, TEMP: base, TMP: base, TMPDIR: base, PATH: path.dirname(binary),
    GIT_CONFIG_GLOBAL: path.join(base, 'empty'), GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: base, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', LC_ALL: 'C',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'fixture@localhost',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'fixture@localhost'
  }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
  function git(...args) {
    return execFileSync(binary, ['-c', 'core.hooksPath=' + path.join(base, 'disabled'), '-c', 'core.autocrlf=false',
      ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 15000 }).trim()
  }
  git('init', '--quiet', '--template=', '--initial-branch=main')
  git('remote', 'add', 'origin', remote)
  git('config', 'branch.main.remote', 'origin')
  git('config', 'branch.main.merge', 'refs/heads/main')
  write('cartridge.xml', game('1.0'))
  write('index.html', '<p>Before</p>')
  write('art/One Å.txt', 'Example')
  write('.gitignore', 'private/\n*.local\n')
  git('add', '--', 'cartridge.xml', 'index.html', 'art', '.gitignore')
  git('commit', '--quiet', '-m', 'First')
  const commit = git('rev-parse', 'HEAD')
  git('switch', '--quiet', '--create', 'candidate')
  write('cartridge.xml', game('1.1'))
  write('index.html', '<p>After</p>')
  write('art/New.txt', 'Next')
  change?.({ git, file, write })
  git('add', '--', 'cartridge.xml', 'index.html', 'art')
  git('commit', '--quiet', '-m', 'Next')
  const next = git('rev-parse', 'HEAD')
  git('update-ref', tracking, next)
  git('switch', '--quiet', 'main')
  const options = { binary, root, scratch: empty }
  const selection = { source, branch: 'main', commit, next, kind: 'game' }
  const review = () => reviewCheckout(options, selection)
  return { options, selection, review, git, write, file, root }
}

test('UPD-11 check an exact SHA pair, tracking branch and SSH origin without changing files', t => {
  const h = fixture(t)
  h.write('private/Progress', 'unrelated')
  const index = fs.readFileSync(h.file('.git/index'))
  const review = h.review()
  assert.ok(Object.isFrozen(review))
  assert.equal(review.fromTree, h.git('rev-parse', 'HEAD^{tree}'))
  assert.equal(review.toTree, h.git('rev-parse', 'candidate^{tree}'))
  assert.equal(review.source, source)
  assert.equal(h.git('rev-parse', 'HEAD'), h.selection.commit)
  assert.equal(h.git('remote', 'get-url', 'origin'), remote)
  assert.deepEqual(fs.readFileSync(h.file('.git/index')), index)
  assert.equal(fs.readFileSync(h.file('private/Progress'), 'utf8'), 'unrelated')
})

test('UPD-11 a different branch, fork, upstream, push URL or checkout cannot inherit a review', t => {
  const h = fixture(t)
  const { git, selection, options, review } = h
  for (const changes of [{ branch: 'elsewhere' }, { source: source + '-fork' }, { next: selection.commit },
    { commit: '5'.repeat(40) }, { branch: 'main\n' }, { kind: 'controller' }]) {
    assert.throws(() => reviewCheckout(options, { ...selection, ...changes }))
  }
  assert.throws(() => reviewCheckout({ ...options, root: h.file('art') }, selection))
  for (const [name, value] of [
    ['branch.main.remote', 'other'], ['branch.main.merge', 'refs/heads/other'],
    ['remote.origin.url', 'https://github.com/example/fork.git'],
    ['remote.origin.fetch', '+refs/heads/*:refs/other/*']
  ]) {
    const old = git('config', name)
    git('config', name, value)
    assert.throws(review)
    git('config', name, old)
  }
  git('config', 'remote.origin.pushurl', 'https://github.com/example/fork.git')
  assert.throws(review)
  git('config', 'remote.origin.pushurl', source + '.git')
  assert.equal(review().next, selection.next)
  git('config', '--add', 'remote.origin.url', source)
  assert.throws(review)
  assert.equal(git('rev-parse', 'HEAD'), selection.commit)
})

test('UPD-11 decline custom configuration, links and operations in progress', t => {
  const { file, write, git, review, root, options, selection } = fixture(t)
  for (const setting of ['include.path', 'core.worktree', 'core.hooksPath', 'core.fsmonitor', 'credential.helper',
    'filter.custom.clean', 'http.proxy', 'extensions.worktreeConfig']) {
    const config = file('.git/config')
    const initial = fs.readFileSync(config)
    git('config', '--local', setting, 'unavailable')
    assert.throws(review)
    fs.writeFileSync(config, initial)
  }
  for (const name of ['MERGE_HEAD', 'index.lock', 'rebase-apply/info', 'BISECT_START', 'sequencer/todo',
    'objects/info/alternates', 'objects/pack/example.promisor', 'info/attributes', 'shallow',
    'info/sparse-checkout', 'config.worktree', 'commondir']) {
    const target = '.git/' + name
    write(target, 'test')
    assert.throws(review)
    fs.unlinkSync(file(target))
    if (name.includes('/') && !name.startsWith('objects/') && !name.startsWith('info/')) {
      fs.rmdirSync(path.dirname(file(target)))
    }
  }
  if (process.platform !== 'win32') {
    const alias = path.join(path.dirname(root), 'alias')
    fs.symlinkSync(root, alias)
    assert.throws(() => reviewCheckout({ ...options, root: alias }, selection))
    fs.symlinkSync(file('.git/HEAD'), file('.git/refs/other'))
    assert.throws(review)
    fs.unlinkSync(file('.git/refs/other'))
  }
  assert.ok(review().config)
})

test('UPD-11 tracked edits, untracked files, hidden index edits and staged changes require manual review', t => {
  const { write, git, review, file } = fixture(t)
  write('local.txt', 'keep')
  assert.throws(review)
  fs.unlinkSync(file('local.txt'))
  git('update-index', '--assume-unchanged', 'index.html')
  write('index.html', '<p>Local</p>')
  assert.throws(review)
  git('update-index', '--no-assume-unchanged', 'index.html')
  assert.throws(review)
  git('add', '--', 'index.html')
  assert.throws(review)
  assert.equal(fs.readFileSync(file('index.html'), 'utf8'), '<p>Local</p>')
})

test('UPD-11 detect ignored additions including aliases and occupied parent folders', t => {
  const { file, write, review } = fixture(t, ({ git, write }) => {
    write('private/New.local', 'incoming')
    git('add', '--force', '--', 'private/New.local')
  })
  assert.ok(review().toTree)
  for (const name of ['private/New.local', 'private/new.local', 'private/other.local']) {
    write(name, 'preserve')
    assert.throws(review)
    assert.equal(fs.readFileSync(file(name), 'utf8'), 'preserve')
    fs.unlinkSync(file(name))
    fs.rmdirSync(file('private'))
  }
})

test('UPD-11 a locally diverged history cannot fast-forward and remains intact', t => {
  const { git, write, review, selection, options } = fixture(t)
  write('notes.md', 'preserve')
  git('add', '--', 'notes.md')
  git('commit', '--quiet', '-m', 'Independent work')
  const commit = git('rev-parse', 'HEAD')
  assert.throws(review)
  assert.throws(() => reviewCheckout(options, { ...selection, commit }))
  assert.equal(git('rev-parse', 'HEAD'), commit)
})
