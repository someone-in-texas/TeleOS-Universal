'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { reviewCheckout, advanceCheckout } = require('../src/updates/checkout.cjs')
const { channels } = require('../src/host/channels.cjs')

const [, , binary, flag, build, ...extra] = process.argv
assert.ok(binary && path.isAbsolute(binary) && !extra.length)
if (flag !== undefined) {
  assert.equal(flag, '--channels')
  assert.match(build, /^[0-9a-f]{64}$/)
}
assert.equal(path.basename(binary).toLowerCase(), process.platform === 'win32' ? 'git.exe' : 'git')
const source = 'https://github.com/example/one'
const remote = 'git@github.com:example/one.git'
const tracking = 'refs/remotes/origin/main'
const game = version => '<cartridge schema="1" id="example.one"><title>Test</title>' +
  '<runtime type="web"/><version>' + version + '</version></cartridge>\n'

// Never take a checkout from the command line. Every operation below is
// on a new, disposable repository with no shared objects or real remote.
function fixture(t, change, setup, workspace = '') {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'fast-forward-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }))
  const root = path.join(base, workspace, 'One game Å')
  const empty = path.join(base, 'scratch space')
  fs.mkdirSync(root, { recursive: true })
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
  setup?.({ git, file, write })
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
  const helper = path.join(base, 'helper')
  fs.mkdirSync(helper)
  const channel = build ? channels(path.resolve(__dirname, '..'), build, helper) :
    { checkout: () => fs.existsSync(file('.git/teleos-shop-pin')) ? 'pinned' : 'direct' }
  const apply = (item, options) => advanceCheckout(item, {
    channels: channel, active: () => true, confirm: () => true, ...options
  })
  return { options, selection, review, git, write, file, root, apply }
}

test('UPD-11 check an exact SHA pair, tracking branch and SSH origin without changing files', t => {
  const h = fixture(t)
  h.write('private/Progress', 'unrelated')
  const index = fs.readFileSync(h.file('.git/index'))
  const review = h.review()
  assert.ok(Object.isFrozen(review))
  assert.deepEqual(fs.readdirSync(h.options.scratch), [])
  assert.equal(review.fromTree, h.git('rev-parse', 'HEAD^{tree}'))
  assert.equal(review.toTree, h.git('rev-parse', 'candidate^{tree}'))
  assert.equal(review.source, source)
  assert.equal(h.git('rev-parse', 'HEAD'), h.selection.commit)
  assert.equal(h.git('remote', 'get-url', 'origin'), remote)
  assert.deepEqual(fs.readFileSync(h.file('.git/index')), index)
  assert.equal(fs.readFileSync(h.file('private/Progress'), 'utf8'), 'unrelated')
  const folder = path.join(h.options.scratch, '.cache', 'rosetta')
  fs.mkdirSync(folder, { recursive: true })
  assert.throws(h.review)
  const file = path.join(folder, 'keep')
  fs.writeFileSync(file, 'unrelated')
  assert.throws(h.review)
  assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated')
})

test('UPD-11 validate candidate pages and art from Git before review without switching the checkout', t => {
  const { encode } = require('../src/photos/pixels.cjs')
  const h = fixture(t, ({ write }) => {
    const xml = game('1.1').replace('type="web"', 'type="web" root="art/site"')
    write('cartridge.xml', xml.replace('</cartridge>',
      '<developerLog src="news.html"/><icon src="art/icon.png"/></cartridge>'))
    write('art/site/index.html', '<p>Next</p>')
    write('art/site/news.html', '<p>Release notes</p>')
    write('art/icon.png', encode({ width: 1, height: 1, rgba: Buffer.from([0, 5, 25, 255]) }))
  }, ({ write, git }) => {
    write('index.html', '')
    git('add', '--', 'index.html')
  })
  const item = h.review()
  assert.equal(item.to.version, '1.1')
  assert.equal(h.git('rev-parse', 'HEAD'), h.selection.commit)
  assert.equal(fs.existsSync(h.file('art/site')), false)
  assert.equal(fs.readFileSync(h.file('index.html')).length, 0)
  assert.deepEqual(fs.readdirSync(h.options.scratch), [])
  h.apply(item)
  assert.equal(fs.readFileSync(h.file('art/site/index.html'), 'utf8'), '<p>Next</p>')
  assert.equal(fs.readFileSync(h.file('art/site/news.html'), 'utf8'), '<p>Release notes</p>')
})

test('UPD-11 absent or unusable candidate pages and covers cannot borrow a file from the old checkout', t => {
  for (const problem of ['missing', 'empty', 'case', 'log', 'image', 'reserved']) {
    const h = fixture(t, ({ write }) => {
      let xml = game('1.1')
      if (problem === 'empty') write('index.html', '')
      if (problem === 'case') xml = xml.replace('type="web"', 'type="web" entry="Index.html"')
      if (problem === 'missing') xml = xml.replace('type="web"', 'type="web" root="art"')
      if (problem === 'log') xml = xml.replace('</cartridge>', '<developerLog src="art/news.html"/></cartridge>')
      if (problem === 'image') xml = xml.replace('</cartridge>', '<icon src="art/New.txt"/></cartridge>')
      if (problem === 'reserved') {
        xml = xml.replace('type="web"', 'type="web" entry="art/token.html"')
        write('art/token.html', '<p>Excluded from game snapshots</p>')
      }
      write('cartridge.xml', xml)
    })
    assert.throws(h.review, undefined, problem)
    assert.equal(h.git('rev-parse', 'HEAD'), h.selection.commit)
    assert.equal(h.git('for-each-ref', 'refs/teleos'), '')
    assert.equal(fs.readFileSync(h.file('index.html'), 'utf8'), '<p>Before</p>')
    assert.deepEqual(fs.readdirSync(h.options.scratch), [])
  }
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

test('UPD-11 exact fast-forward retains origin, old ref and ignored work without running hooks', t => {
  const { git, write, review, apply, selection, file } = fixture(t)
  write('private/Saved.local', 'personal')
  write('.git/hooks/post-merge', '#!/bin/sh\necho ran > private/hook.local\n')
  fs.chmodSync(file('.git/hooks/post-merge'), 0o755)
  const inspected = review()
  assert.equal(inspected.from.version, '1.0')
  assert.equal(inspected.to.version, '1.1')
  assert.throws(() => apply({ ...inspected }))
  const result = apply(inspected, { confirm(item) {
    assert.equal(item, inspected)
    assert.equal(git('rev-parse', 'HEAD'), selection.commit)
    return true
  } })
  assert.equal(result.previous, selection.commit)
  assert.equal(result.commit, selection.next)
  assert.equal(git('rev-parse', 'HEAD'), result.commit)
  assert.equal(git('rev-parse', 'refs/teleos/previous'), selection.commit)
  assert.equal(git('rev-parse', result.recovery), selection.commit)
  assert.equal(git('remote', 'get-url', 'origin'), remote)
  assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/main')
  assert.equal(fs.readFileSync(file('private/Saved.local'), 'utf8'), 'personal')
  assert.equal(fs.existsSync(file('private/hook.local')), false)
  assert.equal(fs.readFileSync(file('index.html'), 'utf8'), '<p>After</p>')
  assert.equal(git('status', '--porcelain'), '')
  assert.throws(() => apply(inspected))
})

test('UPD-11 interrupt after recording recovery and resume only through a fresh review', t => {
  const { file, git, selection, review, apply } = fixture(t)
  const first = review()
  assert.throws(() => apply(first, { active: () => !fs.existsSync(file('.git/refs/teleos/previous')) }))
  assert.equal(git('rev-parse', 'HEAD'), selection.commit)
  assert.equal(git('rev-parse', 'refs/teleos/previous'), selection.commit)
  assert.equal(git('rev-parse', 'refs/teleos/recovery/' + selection.commit), selection.commit)
  assert.equal(fs.readFileSync(file('index.html'), 'utf8'), '<p>Before</p>')
  assert.throws(() => apply(first))
  assert.equal(apply(review()).commit, selection.next)
})

test('UPD-11 changes at confirmation, a pin or a stale approval never advance the selected branch', t => {
  for (const change of ['cancel', 'edit', 'pin', 'origin', 'tip', 'checkout', 'reserved']) {
    const { git, file, write, review, selection, apply } = fixture(t)
    const first = review()
    assert.throws(() => apply(first, { confirm() {
      if (change === 'edit') write('index.html', 'changed')
      if (change === 'pin') write('.git/teleos-shop-pin', '')
      if (change === 'origin') git('config', 'remote.origin.pushurl', source + '-other')
      if (change === 'tip') git('update-ref', tracking, selection.commit)
      if (change === 'checkout') git('switch', '--quiet', '--create', 'unrelated')
      if (change === 'reserved') git('update-ref', 'refs/teleos/previous', selection.next)
      return change !== 'cancel'
    } }), change)
    assert.throws(() => apply(first))
    assert.equal(git('rev-parse', 'refs/heads/main'), selection.commit)
    assert.equal(fs.existsSync(file('.git/refs/teleos/previous')), change === 'reserved')
    assert.equal(fs.readFileSync(file('index.html'), 'utf8'), change === 'edit' ? 'changed' : '<p>Before</p>')
  }
})

test('UPD-11 no activation for a package identity change, a new minimum or an unverified release', t => {
  for (const alteration of ['id', 'minimum', 'release']) {
    const { git, review, selection, apply } = fixture(t, ({ write }) => {
      const xml = game('1.1')
      const extra = alteration === 'minimum' ? '<minimumTeleOSVersion>9</minimumTeleOSVersion>' :
        '<updatePolicy>release</updatePolicy>'
      write('cartridge.xml', alteration === 'id' ? xml.replace('example.one', 'example.two') :
        xml.replace('</cartridge>', extra + '</cartridge>'))
    })
    if (alteration === 'id') assert.throws(review)
    else {
      const current = review()
      let asked = false
      assert.throws(() => apply(current, { confirm() { asked = true; return true } }))
      assert.equal(asked, false)
    }
    assert.equal(git('rev-parse', 'HEAD'), selection.commit)
  }
})

const { playerSettings } = require('../tools/player-access.cjs')
const defaultName = 'Settings/Contributor.conf'
const localName = 'Settings/Contributor.local.conf'
const siteName = 'Settings/Website.local.conf'
const off = { override: false, website: null }
const present = { override: true, website: null }

// Install only tracked defaults and instructions in the synthetic Git fixture.
// Never read or write the user's settings or a repository outside it.
function player(t, change, development = false) {
  const h = fixture(t, undefined, ({ git, file, write }) => {
    for (const [name, target] of [[defaultName, defaultName], ['ignore.in', '.gitignore'], ['AGENTS.md.in', 'AGENTS.md']]) {
      write(target, fs.readFileSync(development ? path.join(__dirname, '..', target)
        : path.join(__dirname, '..', 'player', name)))
    }
    git('add', '--', defaultName, '.gitignore', 'AGENTS.md')
    change?.({ git, file, write })
  })
  const settings = extra => playerSettings(h.options, { ...h.selection, ...extra })
  return { ...h, settings }
}

test('AGENT-01 source and player checkouts require distinct local confirmation', t => {
  const source = player(t, undefined, true)
  const packaged = player(t)
  for (const h of [source, packaged]) {
    const instructions = fs.readFileSync(h.file('AGENTS.md'), 'utf8')
    assert.match(instructions, /\*\*Yes, I understand\*\* in a new message/)
    assert.deepEqual(h.settings(), off)
    assert.equal(fs.readFileSync(h.file(defaultName), 'utf8'), '0\n')
    assert.equal(h.git('check-ignore', '--', localName), localName)
    assert.equal(h.git('check-ignore', '--', siteName), siteName)
  }
  source.write(localName, '1\n')
  assert.deepEqual(source.settings(), present)
  assert.deepEqual(packaged.settings(), off)
  assert.equal(source.git('status', '--porcelain'), '')
  source.write(localName, '1\n1\n')
  assert.deepEqual(source.settings(), off)
  source.write(localName, '1\n')
  source.git('add', '-f', '--', localName)
  assert.deepEqual(source.settings(), off)
})

test('AGENT-01 an untouched checkout is off and the ignored override never grants consent', t => {
  const { file, write, settings, git } = player(t)
  const index = fs.readFileSync(file('.git/index'))
  assert.equal(fs.readFileSync(file(defaultName), 'utf8'), '0\n')
  assert.deepEqual(settings(), off)
  assert.ok(!fs.existsSync(file(localName)))
  write(localName, '1\n')
  assert.deepEqual(settings(), present)
  assert.deepEqual(settings({ source: source + '-fork' }), off)
  assert.deepEqual(settings({ branch: 'other' }), off)
  assert.deepEqual(settings({ commit: 'b'.repeat(40) }), off)
  assert.deepEqual(fs.readFileSync(file('.git/index')), index)
  assert.equal(git('status', '--porcelain'), '')
  for (const value of ['', '1', '1\n1\n', 'yes\n', '1\r\n', '0\n', '1\n\n', '1\0', '\uFEFF1\n']) {
    write(localName, value)
    assert.deepEqual(settings(), off)
    assert.equal(fs.readFileSync(file(localName), 'utf8'), value)
  }
  write(localName, '1\n')
  write(defaultName, '1\n')
  assert.deepEqual(settings(), off)
  write(defaultName, '0\n')
  git('update-index', '--assume-unchanged', defaultName)
  assert.deepEqual(settings(), off)
  git('update-index', '--no-assume-unchanged', defaultName)
  git('add', '-f', '--', localName)
  assert.deepEqual(settings(), off)
})

test('AGENT-01 an unignored, linked, hardlinked or committed override is off', t => {
  const { file, settings, write } = player(t)
  write(localName, '1\n')
  write('.gitignore', 'elsewhere\n')
  assert.deepEqual(settings(), off)
  write('.gitignore', '/' + localName + '\n')
  assert.deepEqual(settings(), present)
  fs.linkSync(file(localName), file('elsewhere'))
  assert.deepEqual(settings(), off)
  fs.unlinkSync(file('elsewhere'))
  if (process.platform !== 'win32') {
    fs.renameSync(file(localName), file('elsewhere'))
    fs.symlinkSync(file('elsewhere'), file(localName))
    assert.deepEqual(settings(), off)
    fs.unlinkSync(file(localName))
    fs.renameSync(file('elsewhere'), file(localName))
    fs.renameSync(file('Settings'), file('Other'))
    fs.symlinkSync(file('Other'), file('Settings'))
    assert.deepEqual(settings(), off)
  }
  const tracked = player(t, ({ git, write }) => {
    write(localName, '1\n')
    git('add', '-f', '--', localName)
  })
  assert.deepEqual(tracked.settings(), off)
  tracked.git('rm', '--cached', '--', localName)
  assert.deepEqual(tracked.settings(), off)
  const committed = player(t, ({ git, write }) => {
    write(defaultName, '1\n')
    git('add', '--', defaultName)
  })
  committed.write(defaultName, '0\n')
  committed.write(localName, '1\n')
  assert.deepEqual(committed.settings(), off)
  assert.deepEqual(playerSettings(committed.options), off)
})

test('AGENT-03 website review is opt-in and returns one literal value without resolving it', t => {
  const { file, write, settings } = player(t)
  const review = () => settings({ reviewWebsite: true })
  const value = '  $HOME/Companion Site/$(touch forbidden) *  '
  write(siteName, value + '\n')
  assert.deepEqual(review(), off)
  write(localName, '1\n')
  assert.deepEqual(settings(), present)
  assert.deepEqual(review(), { override: true, website: value })
  assert.equal(fs.readFileSync(file(siteName), 'utf8'), value + '\n')
  assert.ok(!fs.existsSync(file('forbidden')))
  for (const bad of ['a\nb\n', 'a\0b\n', 'a\r', '\n', Buffer.from([0xff])]) {
    write(siteName, bad)
    assert.deepEqual(settings(), present)
    assert.deepEqual(review(), off)
  }
  fs.unlinkSync(file(siteName))
  assert.deepEqual(review(), present)
})

test('AGENT-02 an independent checkpoint root is required even inside a Git parent', t => {
  const { checkpoint } = require('../tools/project.cjs')
  const h = fixture(t, null, null, path.join('Personal', 'MyCartridges'))
  const index = fs.readFileSync(h.file('.git/index'))
  h.write('AGENTS.md', 'Read these instructions.')
  h.write('CLAUDE.md', 'More instructions.')
  const report = checkpoint('game', h.options)
  assert.ok(report.independent)
  assert.deepEqual(report.instructions, ['AGENTS.md', 'CLAUDE.md'])
  assert.deepEqual(fs.readFileSync(h.file('.git/index')), index)
  assert.throws(() => checkpoint('controller', h.options))
  h.write('MyCartridges/Untracked/cartridge.xml', 'inner')
  assert.throws(() => checkpoint('game', { ...h.options, root: h.file('MyCartridges/Untracked') }))
  const alias = h.file('MyCartridges/Linked')
  fs.mkdirSync(alias)
  fs.writeFileSync(path.join(alias, '.git'), 'gitdir: ../../.git\n')
  assert.throws(() => checkpoint('game', { ...h.options, root: alias }))
  fs.linkSync(h.file('AGENTS.md'), h.file('copy'))
  assert.throws(() => checkpoint('game', h.options))
  assert.deepEqual(fs.readFileSync(h.file('.git/index')), index)
  assert.equal(h.git('rev-parse', 'HEAD'), h.selection.commit)
})
