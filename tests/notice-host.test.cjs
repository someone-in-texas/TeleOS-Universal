'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const { execFileSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { readAnnouncement } = require('../src/updates/github.cjs')
const { checkout, sourceRoot, desktopNotices } = require('../src/host/notice-source.cjs')
const { data, installed, origin } = require('./console-notices.cjs')

const prefix = '/repos/someone-in-texas/TeleOS-Universal'
const latest = '/releases/latest'
const main = '/git/ref/heads/main'
const tag = '/git/ref/tags/v3.0.4'
const pkg = '/contents/package.json?ref=' + data.commit
const commit = { type: 'commit', sha: data.commit }

function records() {
  const stamp = '2026-11-01T00:00:00Z'
  return {
    [latest]: { id: Number(data.id), draft: false, prerelease: false, tag_name: data.tag,
      target_commitish: 'ignore-this', name: 'TeleOS 3.0.4', body: data.summary,
      published_at: stamp, updated_at: stamp, assets: [{ url: 'https://example.invalid/never' }] },
    '': { full_name: prefix.slice(7), private: false, visibility: 'public', disabled: false,
      default_branch: 'main', id: Number(origin.repository), owner: { id: Number(origin.owner) } },
    [main]: { ref: 'refs/heads/main', object: commit },
    [tag]: { ref: 'refs/tags/v3.0.4', object: commit },
    [pkg]: { ...require('../package.json'), version: data.version, teleosBuild: data.build,
      teleosUpdate: { library: data.library, minimumBuild: data.minimumBuild, targets: data.targets } }
  }
}

function transport(files = records(), options = {}) {
  const wire = { files, paths: [], replies: [], send(request, respond) {
    const route = request.path.slice(prefix.length)
    const content = files[route]
    assert.equal(request.path, prefix + route)
    assert.ok(Object.hasOwn(files, route))
    assert.equal(request.hostname, 'api.github.com')
    assert.equal(request.method, 'GET')
    assert.equal(request.protocol, 'https:')
    assert.equal(request.port, 443)
    assert.equal(request.agent, false)
    assert.equal(request.rejectUnauthorized, true)
    assert.deepEqual(request.headers, {
      'User-Agent': 'TeleOS-Universal', 'X-GitHub-Api-Version': '2026-03-10', 'Accept-Encoding': 'identity',
      Accept: route.startsWith('/contents/') ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'
    })
    wire.paths.push(route)
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(JSON.stringify(content, null, 2) + '\n')
    const reply = Object.assign(Readable.from(options.chunks ?? [bytes.subarray(0, 11), bytes.subarray(11)]), {
      statusCode: options.status ?? 200, complete: options.complete ?? true,
      headers: { 'content-length': String(bytes.length), ...options.headers }
    })
    wire.replies.push(reply)
    return Object.assign(new EventEmitter(), { end() { respond(reply) } })
  } }
  return wire
}

const read = wire => readAnnouncement(new AbortController().signal, wire.send)

test('anonymous release lookup uses only the official repository and remotely supplied public commits', async () => {
  const wire = transport()
  assert.deepEqual(await read(wire), data)
  assert.deepEqual(wire.paths, [latest, '', main, tag, pkg])
  assert.ok(wire.replies.every(r => r.destroyed))
  const original = records()
  delete original[latest].updated_at
  assert.deepEqual(await read(transport(original)), data)
  const annotated = records()
  const object = 'b'.repeat(40), tip = 'a'.repeat(40)
  annotated[tag].object = { type: 'tag', sha: object }
  annotated['/git/tags/' + object] = { tag: data.tag, sha: object, object: commit }
  annotated[main].object = { type: 'commit', sha: tip }
  const compare = '/compare/' + tip + '...' + data.commit + '?per_page=1'
  annotated[compare] = { status: 'behind', base_commit: { sha: tip },
    merge_base_commit: commit, ahead_by: 0, behind_by: 2 }
  assert.deepEqual(await read(transport(annotated)), data)
  annotated[compare].status = 'diverged'
  await assert.rejects(read(transport(annotated)))
  annotated[compare].status = 'behind'
  annotated['/git/tags/' + object].tag = 'v9'
  await assert.rejects(read(transport(annotated)))
})

test('a tag, a draft, a prerelease or a different owner, branch or build cannot announce an update', async () => {
  for (const change of [
    r => { delete r[latest] }, r => { r[latest] = [] }, r => { r[latest].draft = true },
    r => { r[latest].prerelease = true }, r => { r[latest].published_at = null },
    r => { r[latest].published_at = '2026-02-31T00:00:00Z' }, r => { r[latest].updated_at = 'bad' },
    r => { r[latest].tag_name = '../other' }, r => { r[latest].tag_name = 'boot-integration' },
    r => { r[''].owner.id++ }, r => { r[''].id++ }, r => { r[''].private = true },
    r => { r[''].full_name += '-fork' }, r => { r[''].default_branch = 'boot-integration' },
    r => { r[tag].ref = 'refs/heads/main' }, r => { r[main].object = {type:'tree', sha:data.commit} },
    r => { r[pkg].version = '3.0.3' }, r => { r[pkg].name += '-fork' }, r => { r[pkg].teleosBuild = -5 },
    r => { delete r[pkg].teleosUpdate }, r => { r[pkg].teleosUpdate.library = 'other' },
    r => { r[pkg] = Buffer.from(JSON.stringify(r[pkg], null, 2).replace('{', '{"version":"1",') + '\n') }
  ]) {
    const files = records()
    change(files)
    await assert.rejects(read(transport(files)), undefined, String(change))
  }
})

test('release text cannot supply links, commands or markup to the console', async () => {
  for (const body of ['[x](https://example.invalid)', 'https://example.invalid/', '# Header', null,
    'a'.repeat(201), '<button>', 'Hello\u202E', '`code`']) {
    const wire = transport()
    wire.files[latest].body = body
    assert.match((await read(wire)).summary, /^See the release notes on GitHub/)
  }
  const wire = transport()
  wire.files[latest].body = 'More controller options.\n\n[Link](https://example.invalid)'
  assert.equal((await read(wire)).summary, 'More controller options.')
  wire.files[latest].name = '[Withdrawn] TeleOS 3.0.4'
  assert.deepEqual(await read(wire), { ...data, kind:'withdrawn', summary:'' })
})

test('offline, rate-limited, ambiguous, oversized and redirected responses never trigger another request', async () => {
  for (const invalid of [
    { status: 404 }, { status: 429 }, { status: 403 }, { status: 302 }, { status: 206 }, { complete: false },
    { headers: { location: 'https://example.invalid' } }, { headers: { 'content-range': 'bytes 1-3/4' } },
    { headers: { 'content-encoding': 'gzip' } }, { chunks: [] }, { chunks: [Buffer.alloc(128 * 1024 + 1)] },
    ...['0', '64', '999999', '100,100'].map(size => ({ headers: { 'content-length': size } }))
  ]) {
    const wire = transport(records(), invalid)
    await assert.rejects(read(wire))
    assert.equal(wire.replies[0].destroyed, true)
    assert.deepEqual(wire.paths, [latest])
  }
  await assert.rejects(readAnnouncement(AbortSignal.abort(), assert.fail), { name:'AbortError' })
  const abort = new AbortController()
  await assert.rejects(readAnnouncement(abort.signal, request => {
    const socket = new EventEmitter()
    request.signal.addEventListener('abort', () => socket.emit('error', request.signal.reason))
    socket.end = () => abort.abort()
    return socket
  }), { name: 'AbortError' })
})

test('Boot skips desktop notice storage, a standalone channel helper keeps manual help', async () => {
  const distribution = { services: { channel: {} } }
  const options = { target: 'linux-x64', distribution, home: {}, online: assert.fail,
    storage: { notices: assert.fail } }
  assert.equal(desktopNotices(options, { TELEOS_BOOT_SESSION: '1', TELEOS_OFFLINE: '1' }), undefined)
  let opened = 0
  options.storage.notices = () => {
    opened++
    return { current: () => null, write: assert.fail }
  }
  const service = desktopNotices(options, {})
  await service.start()
  await service.checkNow()
  await service.automatic(true)
  await service.tick(true)
  assert.equal(opened, 1)
  assert.equal(service.state.writable, true)
  assert.equal(service.state.ready, false)
  assert.equal(service.state.automatic, false)
  assert.match(service.state.message, /manual help/)
  service.close()
})

test('only a default source build at the verified checkout output path is eligible', () => {
  const home = { officialBundle: true, buildID: 'a'.repeat(16) }
  const target = 'linux-arm64'
  const root = path.resolve('example')
  const app = path.join(root, 'out', target + '-' + home.buildID, 'app')
  assert.equal(sourceRoot(app, target, home), root)
  assert.equal(sourceRoot(app, 'linux-x64', home), undefined)
  assert.equal(sourceRoot(path.join(root, 'resources', 'app'), target, home), undefined)
  assert.equal(sourceRoot(app, target, { ...home, officialBundle: false }), undefined)
  assert.equal(sourceRoot(app, target, { ...home, buildID: 'b'.repeat(16) }), undefined)
})

// All refs, objects and origins below are disposable. No transport runs.
function repository(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'notice-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const windows = process.platform === 'win32'
  function git(...args) {
    return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      '-c', 'commit.gpgSign=false', ...args], {
      cwd: root, encoding: 'utf8', windowsHide: true,
      env: { PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null', GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0', ...(windows && { SystemRoot: process.env.SystemRoot }) }
    }).trim()
  }
  git('init', '-q', '-b', 'main', '--template=')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: installed.version, teleosBuild: installed.build }))
  fs.writeFileSync(path.join(root, '.gitignore'), '/.local/\n/out/\n')
  git('add', 'package.json', '.gitignore')
  git('commit', '-qm', 'Sample')
  git('remote', 'add', 'origin', origin.source + '.git')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('branch', '--set-upstream-to=origin/main', 'main')
  const head = git('rev-parse', 'HEAD')
  fs.mkdirSync(path.join(root, '.local'))
  fs.writeFileSync(path.join(root, '.local', 'saves'), 'player fixture')
  const snapshot = () => ['.git/config', '.git/HEAD', '.git/index', 'package.json', '.local/saves']
    .map(name => fs.readFileSync(path.join(root, name)))
  return { root, git, head, snapshot }
}

test('a clean official main at the installed build is identified without editing the checkout', async t => {
  const { root, head, snapshot } = repository(t)
  const before = snapshot()
  assert.equal(await checkout(root, installed), head)
  await assert.rejects(checkout(root, { ...installed, build: 1 }))
  await assert.rejects(checkout(root, { ...installed, version: '3.0.2' }))
  await assert.rejects(checkout(root, installed, AbortSignal.abort()))
  assert.deepEqual(snapshot(), before)
})

test('unsupported checkout shapes, source changes and local builds need manual help', async t => {
  const { root, git, snapshot } = repository(t)
  const denied = async () => {
    const before = snapshot()
    await assert.rejects(checkout(root, installed))
    assert.deepEqual(snapshot(), before)
  }
  git('remote', 'set-url', 'origin', 'https://github.com/example/TeleOS-Universal')
  await denied()
  git('remote', 'set-url', 'origin', origin.source)
  git('remote', 'set-url', '--push', 'origin', 'https://github.com/example/TeleOS-Universal')
  await denied()
  git('config', '--unset', 'remote.origin.pushurl')
  git('config', 'include.path', 'extra.conf')
  await denied()
  git('config', '--unset', 'include.path')
  git('switch', '--quiet', '--detach')
  await denied()
  git('switch', '--quiet', '-c', 'development')
  await denied()
  git('switch', '--quiet', 'main')
  git('update-index', '--assume-unchanged', 'package.json')
  await denied()
  git('update-index', '--no-assume-unchanged', 'package.json')
  fs.appendFileSync(path.join(root, 'package.json'), '\n')
  await denied()
  git('add', 'package.json')
  await denied()
  git('commit', '-qm', 'Unpublished')
  await denied()
})
