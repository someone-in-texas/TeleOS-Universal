'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { checkUpdate } = require('../src/updates/check.cjs')
const { GitHubRateLimit, updateRepository, publicSnapshot, repositorySnapshot, shopSnapshot } = require('../src/updates/github.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')

const tip = 'a'.repeat(40), published = 'b'.repeat(40), annotated = 'c'.repeat(40)
const source = 'https://github.com/example/one'
const folder = join(__dirname, '../vendor/contract/fixtures')
const bytes = readFileSync(join(folder, 'Bench/cartridge.xml'))
const pad = readFileSync(join(folder, 'Pad/Controller.xml'))
const game = { ...releaseInfo('game', bytes), source }
const controller = { ...releaseInfo('controller', pad), source }
const repository = {
  full_name: 'Example/One', private: false, visibility: 'public', disabled: false,
  id: 21, owner: { id: 51 }, default_branch: 'next/one+two',
  url: 'https://example.org', clone_url: 'https://example.org/other.git'
}
const ref = { ref: 'refs/heads/next/one+two', object: { type: 'commit', sha: tip } }
const json = data => ({ value: Buffer.from(JSON.stringify(data)) })

// Inject only the request primitive. Exercise the same URL construction,
// byte accounting, response checks, reader and update decisions as the host.
function transport(replies) {
  const requests = []
  function send(options, receive) {
    const request = new EventEmitter()
    request.end = () => {
      const reply = replies[requests.length]
      requests.push(options)
      if (!reply || reply.error) return request.emit('error', new Error('Synthetic private failure details'))
      const { headers = {}, statusCode = 200, complete = true } = reply
      const chunks = reply.chunks ?? [reply.value]
      const body = Readable.from(chunks)
      receive(Object.assign(body, { statusCode, headers, complete }))
      reply.abort?.()
    }
    return request
  }
  return { requests, send }
}

function fixture(replies, item = game, signal) {
  const { requests, send } = transport(replies)
  const reader = updateRepository(item, signal, send)
  return { reader, requests }
}

test('UPD-04 exact public source and tip use only bounded anonymous GitHub GET requests', async () => {
  const meta = JSON.stringify(repository).replace('"id":21', '"id":9223372036854775807')
    .replace('"id":51', '"id":9007199254740993')
  const { reader, requests } = fixture([{ value: Buffer.from(meta) }, json(ref), { chunks:
    [bytes.subarray(0, 45), bytes.subarray(45)], headers: { 'content-length': String(bytes.length) } }])
  const result = await checkUpdate({ ...game, policy: 'commit' }, reader)
  assert.equal(result.available, false)
  assert.equal(result.observation.repository, '9223372036854775807')
  assert.equal(result.observation.owner, '9007199254740993')
  assert.equal(result.observation.commit, tip)
  assert.equal(result.observation.source, source)
  assert.deepEqual(requests.map(q => q.path), ['/repos/example/one', '/repos/example/one/git/ref/heads/next/one%2Btwo',
    '/repos/example/one/contents/cartridge.xml?ref=' + tip])
  for (const [i, q] of requests.entries()) {
    assert.equal(q.hostname, 'api.github.com')
    assert.equal(q.protocol, 'https:')
    assert.equal(q.port, 443)
    assert.equal(q.method, 'GET')
    assert.equal(q.agent, false)
    assert.equal(q.rejectUnauthorized, true)
    assert.equal(q.auth, undefined)
    assert.ok(q.signal instanceof AbortSignal)
    assert.deepEqual(q.headers, { 'User-Agent': 'TeleOS-Universal', 'X-GitHub-Api-Version': '2026-03-10',
      'Accept-Encoding': 'identity', Accept: 'application/vnd.github' + (i === 2 ? '.raw' : '') + '+json' })
  }
  await assert.rejects(reader.select(source))
})

test('UPD-04 exact branch and controller kind, no unobserved paths, tags or commit IDs', async () => {
  assert.throws(() => fixture([], { ...game, source: 'https://github.com:8443/example/one' }))
  assert.throws(() => fixture([], { ...game, kind: 'system' }))
  const { reader, requests } = fixture([json({ ...repository, default_branch: 'elsewhere' }), json(ref),
    { value: pad }], controller)
  const local = 'd'.repeat(40)
  await assert.rejects(reader.select(source + '-fork'))
  await assert.rejects(reader.select(source, '../other'))
  await assert.rejects(reader.inspect(tip, 'controller'))
  assert.equal(requests.length, 0)
  const selected = await reader.select(source, 'next/one+two')
  await assert.rejects(reader.inspect(tip, 'controller', 'elsewhere'))
  await assert.rejects(reader.inspect(tip, 'game'))
  await assert.rejects(reader.inspect(local, 'controller'))
  await assert.rejects(reader.list(5, 30))
  await assert.rejects(reader.list(2, 300))
  await assert.rejects(reader.reference('v1'))
  await assert.rejects(reader.annotation(local))
  await assert.rejects(reader.compare(tip, local))
  assert.equal(requests.length, 2)
  const item = await reader.inspect(selected.commit, 'controller')
  assert.equal(item.digest, controller.digest)
  assert.equal(requests[2].path, '/repos/example/one/contents/Controller.xml?ref=' + tip)
})

test('UPD-07 resolve an annotated stable tag without following asset links or a different upstream', async () => {
  const name = 'v2.0+2'
  const listed = { tag_name: name, draft: false, prerelease: false, published_at: '2026-02-05T00:00:00Z',
    target_commitish: 'other', tarball_url: 'https://example.org/other.tar.gz' }
  const replies = [json(repository), json(ref), json([listed, { ...listed, tag_name: 'v3', prerelease: true }]),
    json({ ref: 'refs/tags/' + name, object: { type: 'tag', sha: annotated } }),
    json({ sha: annotated, tag: name, object: { type: 'commit', sha: published } }),
    json({ base_commit: { sha: tip }, merge_base_commit: { sha: published }, status: 'behind',
      ahead_by: 0, behind_by: 3 }),
    { value: Buffer.from(bytes.toString().replace('1.0.0', '2.0+2').replace('</cartridge>',
      '<repository>https://github.com/example/other</repository></cartridge>')) }]
  const { reader, requests } = fixture(replies)
  const item = { ...game, policy: 'release' }
  const result = await checkUpdate(item, reader)
  assert.ok(result.available && result.policyChange)
  assert.equal(result.release.source, source)
  assert.equal(result.release.upstream, 'https://github.com/example/other')
  assert.equal(result.release.commit, published)
  assert.deepEqual(result.release.tag, { name, commit: published })
  assert.equal(result.reminder, '2.0.0')
  assert.deepEqual(requests.slice(2).map(q => q.path.slice('/repos/example/one'.length)), [
    '/releases?per_page=30&page=1', '/git/ref/tags/v2.0%2B2', '/git/tags/' + annotated,
    '/compare/' + tip + '...' + published + '?per_page=1', '/contents/cartridge.xml?ref=' + published])
  await assert.rejects(reader.reference('v3'))
  const observed = { ...result.observation, tag: { name, commit: tip }, commit: tip }
  await assert.rejects(checkUpdate(item, fixture(replies).reader, { observed }), /tag moved/)
})

test('UPD-01, UPD-04 stop on substituted repositories, redirects and invalid responses', async () => {
  for (const change of [{ id: '21' }, { id: 1.5 }, { owner: {} }, { owner: { id: -1 } },
    { private: true }, { visibility: 'internal' }, { disabled: true }, { full_name: 'another/one' },
    { default_branch: 'a?ref=b' }, { default_branch: tip }]) {
    const { reader, requests } = fixture([json({ ...repository, ...change })])
    await assert.rejects(reader.select(source))
    assert.equal(requests.length, 1)
  }
  for (const change of [{ ref: 'refs/heads/other' }, { object: { type: 'tag', sha: tip } },
    { object: { type: 'commit', sha: '0'.repeat(40) } }]) {
    const { reader } = fixture([json(repository), json({ ...ref, ...change })])
    await assert.rejects(reader.select(source))
  }
  const meta = json(repository)
  for (const change of [{ statusCode: 302, headers: { location: 'https://example.org' } },
    { statusCode: 206 }, { statusCode: 401 }, { statusCode: 429 }, { error: true },
    { complete: false }, { headers: { 'content-range': 'bytes 1-10/400' } },
    { headers: { 'content-length': '5.4' } }, { headers: { 'content-length': '22' } },
    { headers: { 'content-encoding': 'gzip' } }, { value: Buffer.alloc(0) }, { value: Buffer.of(255) },
    { chunks: [meta.value, Buffer.alloc(512 * 1024)] }]) {
    const { reader, requests } = fixture([{ ...meta, ...change }])
    await assert.rejects(reader.select(source), /^Error: Could not read public GitHub metadata$/)
    assert.equal(requests.length, 1)
  }
  const { reader } = fixture([meta, json(ref), { value: Buffer.alloc(65537) }], controller)
  await assert.rejects(checkUpdate(controller, reader), /public GitHub metadata/)
})

test('UPD-02 abort a pending read and stop within a fixed request budget', async () => {
  const stop = new AbortController()
  const pending = fixture([{ ...json(repository), abort: () => stop.abort() }, json(ref)], game, stop.signal)
  await assert.rejects(checkUpdate(game, pending.reader, { signal: stop.signal }), { name: 'AbortError' })
  assert.equal(pending.requests.length, 1)
  const { reader, requests } = fixture([json(repository), json(ref), ...Array(48).fill(json([]))])
  await reader.select(source)
  for (let i = 0; i < 46; i++) await reader.list(1, 30)
  await assert.rejects(reader.list(1, 30))
  assert.equal(requests.length, 48)
})

const shop = { kind: 'shop', source, owner: '51', repository: '21', branch: repository.default_branch, previous: tip }
const root = 'b3517cd674c7f2071ebf2ec61c3d7bff17ddbb50'
const blob = '1030a8f43725973ba08167df2e99f0c4e8ec04c4'
const detail = { sha: tip, tree: { sha: root } }
const tree = { sha: root, truncated: false,
  tree: [{ type: 'blob', mode: '100644', sha: blob, size: 7, path: 'TeleOS-Shop.xml', url: 'https://example.org' }] }
const compare = (a, b) => ({ base_commit: { sha: a }, merge_base_commit: { sha: b },
  status: 'behind', ahead_by: 0, behind_by: 2 })

test('SHOP-04 selected public identity, shared tree, exact raw blobs and final default branch recheck', async () => {
  const { requests, send } = transport([json(repository), json(ref), json(detail), json(tree),
    { value: Buffer.from('<shop/>') }, json(repository), json(ref)])
  const stop = new AbortController()
  const reader = await publicSnapshot(shop, stop.signal, send)
  assert.equal(reader.revision.commit, tip)
  assert.equal(reader.revision.owner, '51')
  assert.equal(reader.revision.branch, shop.branch)
  assert.equal(requests.length, 2)
  const read = () => reader.file('TeleOS-Shop.xml', 7)
  const [first, second] = await Promise.all([read(), read()])
  first.fill(0)
  assert.equal(second.toString(), '<shop/>')
  assert.equal((await read()).toString(), '<shop/>')
  await assert.rejects(reader.file('TeleOS-Shop.xml', 6))
  await assert.rejects(reader.file('TeleOS-shop.xml'))
  await assert.rejects(reader.file('other'))
  assert.equal((await reader.recheck()).commit, tip)
  const refPath = '/git/ref/heads/next/one%2Btwo'
  assert.deepEqual(requests.map(q => q.path), ['', refPath, '/git/commits/' + tip,
    '/git/trees/' + root + '?recursive=1', '/git/blobs/' + blob, '', refPath].map(s => '/repos/example/one' + s))
  for (const q of requests) {
    assert.equal(q.hostname, 'api.github.com')
    assert.equal(q.auth, undefined)
    assert.equal(q.method, 'GET')
    assert.equal(q.headers.Authorization, undefined)
  }
  assert.equal(requests[4].headers.Accept, 'application/vnd.github.raw+json')
  stop.abort()
  await assert.rejects(read(), { name: 'AbortError' })
})

test('SHOP-04 a Gallery refresh reuses only media that matches the new tree and always fetches XML', async () => {
  const { refreshGallery } = require('../src/updates/gallery.cjs')
  const { previous, xml, image, manifest } = require('./public-gallery.cjs')
  const { publicTree } = require('../src/checks/public-source.cjs')
  const { source, branch, owner, repository: id, commit } = previous.revision
  const repo = json({ ...repository, full_name: source.split('/').slice(-2).join('/'), default_branch: branch,
    id: Number(id), owner: { id: Number(owner) } })
  const head = json({ ...ref, ref: 'refs/heads/' + branch })
  const files = new Map([[manifest, xml()], ['art.png', image(1)], ['shot.png', image(2)]])
  const index = publicTree(files)
  const initial = [repo, head, json(compare(tip, commit)), json({ sha: tip, tree: { sha: index.root } }),
    json({ sha: index.root, truncated: false, tree: index.entries() }), { value: files.get(manifest) }]
  for (const change of ['same', 'missing', 'changed', 'unverified']) {
    const prior = new Map(files)
    if (change === 'missing') prior.delete('shot.png')
    if (change === 'changed' || change === 'unverified') {
      const wrong = Buffer.from(files.get('shot.png'))
      wrong[0] ^= 1
      prior.set('shot.png', wrong)
    }
    const cached = { has: name => prior.has(name), get(name, limit) {
      assert.ok(name.endsWith('.png') && prior.has(name) && limit === 4 * 1024 ** 2)
      return prior.get(name)
    } }
    const fetch = change !== 'same'
    const value = (change === 'unverified' ? prior : files).get('shot.png')
    const { send, requests } = transport([...initial, ...(fetch ? [{ value }] : []), repo, head])
    const reader = (spec, signal) => publicSnapshot(spec, signal, send)
    const result = refreshGallery({ ...previous, files: cached }, { reader })
    if (change === 'unverified') {
      await assert.rejects(result)
      continue
    }
    const next = await result
    assert.deepEqual(next.files, files)
    assert.notEqual(next.files.get('art.png'), prior.get('art.png'))
    const reads = requests.filter(q => q.path.includes('/git/blobs/')).map(q => q.path.split('/').at(-1))
    assert.deepEqual(reads, [manifest, ...(fetch ? ['shot.png'] : [])].map(name => index.file(name).sha))
    assert.ok(requests.at(-1).path.endsWith('/git/ref/heads/' + branch))
  }
})

test('SHOP-04 only rate limit responses report a retry without server details', async () => {
  for (const [statusCode, headers, limited] of [[429, {}, true], [403, { 'retry-after': '30' }, true],
    [403, { 'x-ratelimit-remaining': '0' }, true], [403, {}, false], [404, {}, false],
    [500, { 'retry-after': '30' }, false]]) {
    const { requests, send } = transport([{ statusCode, headers, value: Buffer.from('private failure details') }])
    await assert.rejects(publicSnapshot(shop, undefined, send), error => {
      assert.equal(error instanceof GitHubRateLimit, limited)
      assert.equal(error.message, limited ? 'GitHub’s request limit was reached. Try again later.' :
        'Could not read public GitHub metadata')
      return true
    })
    assert.equal(requests.length, 1)
  }
})

test('SHOP-04 previously accepted commits must lead to the pin on the current public default branch', async () => {
  const spec = { ...shop, kind: 'game', pin: published, previous: annotated }
  const { requests, send } = transport([json(repository), json(ref), json(compare(tip, published)),
    json(compare(published, annotated)), json({ ...detail, sha: published }), json(tree)])
  const reader = await publicSnapshot(spec, null, send)
  assert.equal(reader.head.commit, tip)
  assert.equal(reader.revision.commit, published)
  await reader.index()
  assert.deepEqual(requests.slice(2, 5).map(q => q.path), ['/compare/' + tip + '...' + published + '?per_page=1',
    '/compare/' + published + '...' + annotated + '?per_page=1', '/git/commits/' + published]
    .map(s => '/repos/example/one' + s))
  for (const bad of [{ status: 'diverged' }, { ahead_by: 1 }, { behind_by: 0 },
    { base_commit: { sha: published } }, { merge_base_commit: { sha: annotated } }]) {
    const fake = transport([json(repository), json(ref), json({ ...compare(tip, published), ...bad })])
    await assert.rejects(publicSnapshot(spec, undefined, fake.send))
    assert.equal(fake.requests.length, 3)
  }
})

test('SHOP-04 no source changes, redirects, truncated trees, blob substitutions or moving tips', async () => {
  for (const change of [{ owner: undefined }, { branch: 'else/../one' }, { previous: '0'.repeat(40) },
    { repository: '077' }, { pin: tip }, { source: source + '?other' }, { kind: 'system' }]) {
    const fake = transport([])
    await assert.rejects(publicSnapshot({ ...shop, ...change }, undefined, fake.send))
    assert.equal(fake.requests.length, 0)
  }
  for (const change of [{ owner: { id: 1 } }, { id: 2 }, { default_branch: 'other' }, { disabled: true },
    { private: true }, { visibility: 'private' }, { full_name: 'another/one' }]) {
    const fake = transport([json({ ...repository, ...change })])
    await assert.rejects(publicSnapshot(shop, undefined, fake.send))
    assert.equal(fake.requests.length, 1)
  }
  for (const replies of [
    [json({ ...detail, sha: published })], [json({ ...detail, tree: { sha: '0'.repeat(40) } })],
    [json(detail), json({ ...tree, truncated: true })],
    [json(detail), json(tree), { value: Buffer.from('<Shop/>') }],
    [json(detail), json(tree), { value: Buffer.from('<shop/>+') }],
    [json(detail), json(tree), { statusCode: 302, headers: { location: 'https://other.example' } }]
  ]) {
    const fake = transport([json(repository), json(ref), ...replies])
    const reader = await publicSnapshot(shop, undefined, fake.send)
    await assert.rejects(reader.file('TeleOS-Shop.xml', 256 * 1024))
    assert.equal(fake.requests.length, replies.length + 2)
  }
  const fake = transport([json(repository), json(ref), json(repository),
    json({ ...ref, object: { type: 'commit', sha: published } })])
  const reader = await publicSnapshot(shop, undefined, fake.send)
  await assert.rejects(reader.recheck())
})

test('UPD-07 a pinned listing verifies a published tag, then rejects movement before committing a catalog', async () => {
  const tag_name = 'v2.1.0+7'
  const listed = { tag_name, draft: false, prerelease: false, published_at: '2026-03-05T00:00:00Z' }
  const tag = sha => json({ ref: 'refs/tags/' + tag_name, object: { type: 'commit', sha } })
  for (const moved of [false, true]) {
    const fake = transport([json(repository), json(ref), json([listed]), tag(tip), tag(moved ? published : tip),
      json(repository), json(ref)])
    const reader = await publicSnapshot({ ...shop, kind: 'game', pin: tip }, null, fake.send)
    assert.deepEqual(await reader.published('2.1.0+7'), { name: tag_name, commit: tip })
    if (moved) await assert.rejects(reader.recheck())
    else assert.equal((await reader.recheck()).commit, tip)
    assert.equal(fake.requests[3].path, '/repos/example/one/git/ref/tags/v2.1.0%2B7')
    assert.equal(fake.requests[3].path, fake.requests[4].path)
  }
})

test('SHOP-16 reuse only the exact verified blob and isolate optional branch artwork from pinned reads', async () => {
  const { createHash } = require('node:crypto')
  const name = 'cover.png'
  const id = createHash('sha1').update(Buffer.concat([Buffer.from('tree 37\0' + '100644 ' + name + '\0'),
    Buffer.from(blob, 'hex')])).digest('hex')
  const body = Buffer.from('<shop/>')
  const data = transport([json(repository), json(ref), json(compare(tip, published)),
    json({ sha: tip, tree: { sha: id } }), json({ ...tree, sha: id, tree: [{ ...tree.tree[0], path: name }] }),
    { value: body }, json({ ...detail, sha: published }), json(tree), json(repository), json(ref)])
  const reader = await publicSnapshot({ ...shop, kind: 'game', pin: published, previous: undefined }, undefined, data.send)
  await assert.rejects(reader.coverFile('index.html'))
  await assert.rejects(reader.coverFile('Controller.xml'))
  assert.equal(data.requests.length, 3)
  const first = await reader.coverFile(name, body)
  first.fill(0)
  assert.equal(data.requests.length, 5)
  assert.equal(body.toString(), '<shop/>')
  assert.deepEqual(await reader.coverFile(name, Buffer.from('<shop>!')), body)
  assert.equal(data.requests.length, 6)
  assert.equal(data.requests[3].path, '/repos/example/one/git/commits/' + tip)
  await assert.rejects(reader.file(name, 10))
  assert.deepEqual(await reader.file('TeleOS-Shop.xml', 7, body), body)
  assert.equal(data.requests[6].path, '/repos/example/one/git/commits/' + published)
  await reader.recheck()
  assert.equal(data.requests.length, 10)
})

test('SHOP-12 verified export uses the immutable pin, literal tree path and only one public raw origin', async () => {
  const { createHash } = require('node:crypto')
  const name = 'Space + Café.png'
  const length = 7 + Buffer.byteLength(name) + 1 + 20
  const id = createHash('sha1').update(Buffer.concat([Buffer.from('tree ' + length + '\0' + '100644 ' + name + '\0'),
    Buffer.from(blob, 'hex')])).digest('hex')
  const body = Buffer.from('<shop/>')
  const spec = { ...shop, kind: 'game', pin: published, previous: undefined }
  const setup = [json(repository), json(ref), json(compare(tip, published)),
    json({ sha: published, tree: { sha: id } }), json({ ...tree, sha: id, tree: [{ ...tree.tree[0], path: name }] })]
  const { send, requests } = transport([...setup, { value: body }])
  const reader = await publicSnapshot(spec, undefined, send)
  for (const value of ['../' + name, name.toLowerCase(), 'Space%20%2b%20Caf%C3%A9.png']) {
    await assert.rejects(reader.gameFile(value))
  }
  assert.deepEqual(await reader.gameFile(name), body)
  assert.equal(requests.length, 6)
  const request = requests.at(-1)
  assert.equal(request.path, '/example/one/' + published + '/Space%20%2B%20Caf%C3%A9.png')
  assert.equal(request.hostname, 'raw.githubusercontent.com')
  assert.equal(request.method, 'GET')
  assert.equal(request.agent, false)
  assert.deepEqual(request.headers, { 'User-Agent': 'TeleOS-Universal', 'Accept-Encoding': 'identity', Accept: '*/*' })
  for (const last of [{ value: Buffer.from('<shop>!') }, { value: body, statusCode: 307 },
    { value: body, headers: { 'content-range': 'bytes 0-6/7' } }, { value: Buffer.from('Too long') }]) {
    const data = transport([...setup, last])
    const attempt = await publicSnapshot(spec, undefined, data.send)
    await assert.rejects(attempt.gameFile(name))
  }
  const controller = await publicSnapshot({ ...spec, kind: 'controller' }, undefined, transport(setup).send)
  await assert.rejects(controller.gameFile(name))
})

test('UPD-08 an accepted release stays bound to the old pin across a newer shop version', async () => {
  const approved = { name: 'v1.2.0+one', version: '1.2+one', commit: published }
  const spec = { ...shop, kind: 'game', pin: tip, previous: published, approved }
  const beginning = [json(repository), json(ref), json(compare(tip, published))]
  const reference = sha => json({ ref: 'refs/tags/' + approved.name, object: { type: 'commit', sha } })
  const replies = [...beginning, reference(published)]
  const ok = transport([...replies, reference(published), json(repository), json(ref)])
  const reader = await publicSnapshot(spec, null, ok.send)
  await reader.recheck()
  const paths = ok.requests.map(row => row.path.split('/one/')[1])
  assert.equal(paths[2], 'compare/' + tip + '...' + published + '?per_page=1')
  assert.deepEqual(paths.slice(3, 5), Array(2).fill('git/ref/tags/v1.2.0%2Bone'))
  const moved = transport([...beginning, reference(annotated)])
  await assert.rejects(publicSnapshot(spec, null, moved.send), /tag moved/)
  const late = transport([...replies, reference(tip)])
  const snapshot = await publicSnapshot(spec, null, late.send)
  await assert.rejects(snapshot.recheck(), /tag moved/)
  for (const change of [{ branch: undefined }, { previous: undefined }, { previous: tip },
    { approved: { ...approved, commit: tip } }, { approved: { ...approved, version: '1.2+two' } },
    { approved: { ...approved, name: 'v1.2/../../bad' } }, { kind: 'shop', pin: undefined }]) {
    const blocked = transport([])
    await assert.rejects(publicSnapshot({ ...spec, ...change }, null, blocked.send))
    assert.equal(blocked.requests.length, 0)
  }
})

function manifestReplies(data, sha = tip, name = 'cartridge.xml') {
  const index = require('../src/checks/public-source.cjs').publicTree(new Map([[name, data]]))
  return [json({ sha, tree: { sha: index.root } }),
    json({ sha: index.root, tree: index.entries(), truncated: false }), { value: data }]
}

test('UPD-04 direct source reads a verified root declaration once and rechecks the chosen default branch', async () => {
  const options = { kind: 'game', source }
  const start = [json(repository), json(ref), ...manifestReplies(bytes)]
  const { send, requests } = transport([...start, json(repository), json(ref)])
  const result = await repositorySnapshot(options, null, send)
  assert.equal(result.revision.commit, tip)
  assert.deepEqual(result.discovered, releaseInfo('game', bytes))
  const file = await result.file('cartridge.xml', 65536)
  assert.deepEqual(file, bytes)
  file.fill(0)
  assert.deepEqual(await result.file('cartridge.xml', 65536), bytes)
  await assert.rejects(result.coverFile('cartridge.xml'))
  await result.recheck()
  assert.equal(requests.length, 7)
  assert.equal(requests.some(r => r.hostname !== 'api.github.com' || r.headers.Authorization), false)
  for (const ending of [[json({ ...repository, default_branch: 'other' })],
    [json(repository), json({ ...ref, object: { type: 'commit', sha: annotated } })]]) {
    const reader = await repositorySnapshot(options, null, transport([...start, ...ending]).send)
    await assert.rejects(reader.recheck())
  }
})

test('UPD-07 a release declaration selects a stable ancestor and revalidates the latest eligible tag', async () => {
  const name = 'v1.0'
  const head = Buffer.from(bytes.toString().replace('</cartridge>', '<updatePolicy>release</updatePolicy></cartridge>'))
  const listing = json([{ tag_name: name, draft: false, prerelease: false, published_at: '2026-01-02T00:00:00Z' }])
  const at = sha => json({ ref: 'refs/tags/' + name, object: { type: 'commit', sha } })
  const stable = [listing, at(published), json(compare(tip, published))]
  const start = [json(repository), json(ref), ...manifestReplies(head), ...stable, ...manifestReplies(head, published)]
  const options = { kind: 'game', source }
  for (const changed of [false, true]) {
    const end = changed ? [listing, at(tip)] : [...stable, json(repository), json(ref)]
    const reader = await repositorySnapshot(options, null, transport([...start, ...end]).send)
    assert.deepEqual(reader.tag, { name, commit: published })
    assert.equal(reader.head.commit, tip)
    assert.equal(reader.revision.commit, published)
    assert.deepEqual(await reader.file('cartridge.xml', 65536), head)
    if (changed) await assert.rejects(reader.recheck())
    else await reader.recheck()
  }
})

test('UPD-08 direct export follows its approved branch and refuses an older or unrelated history', async () => {
  const current = { ...game, branch: repository.default_branch, owner: '51', repository: '21', commit: published }
  const options = { source, kind: 'game', current }
  const fork = { ...repository, default_branch: 'another' }
  const start = [json(fork), json(ref)]
  const ok = transport([...start, json(compare(tip, published)), ...start])
  const reader = await repositorySnapshot(options, null, ok.send)
  assert.equal(reader.revision.branch, current.branch)
  assert.equal(reader.revision.commit, tip)
  await reader.recheck()
  assert.equal(ok.requests[1].path, ok.requests.at(-1).path)
  assert.equal(ok.requests[2].path, '/repos/example/one/compare/' + tip + '...' + published + '?per_page=1')
  for (const change of [{ owner: '1' }, { repository: '22' }, { commit: tip }, { source: source + 'x' },
    { pin: {} }, { kind: 'controller' }, { branch: 'other' }, { commit: 'HEAD' }]) {
    const attempt = transport([...start, json(compare(tip, published))])
    await assert.rejects(repositorySnapshot({ ...options, current: { ...current, ...change } }, null, attempt.send))
    assert.ok(attempt.requests.length <= 2)
  }
  const rewritten = [...start, json({ ...compare(tip, published), status: 'diverged' })]
  await assert.rejects(repositorySnapshot(options, null, transport(rewritten).send))
})

test('UPD-07 only an installed tag can be checked before reading release pages', async () => {
  const name = 'v1.0'
  const tag = { name, commit: published }
  const item = { ...game, branch: repository.default_branch, owner: '51', repository: '21', commit: published,
    version: '1.0', policy: 'commit', tag }
  const approved = { ...tag, version: item.version }
  const at = sha => json({ ref: 'refs/tags/' + name, object: { type: 'commit', sha } })
  const start = [json(repository), json(ref)]
  const { reader, requests } = fixture([...start, at(published), { value: bytes }], { ...item, approved })
  assert.equal((await checkUpdate(item, reader)).available, true)
  assert.equal(requests[2].path, '/repos/example/one/git/ref/tags/' + name)
  const moved = fixture([...start, at(tip)], { ...item, approved })
  await assert.rejects(checkUpdate(item, moved.reader), /tag moved/)
  const blocked = fixture([...start, at(published)], item)
  await assert.rejects(checkUpdate(item, blocked.reader))
  assert.equal(blocked.requests.length, 2)
  assert.throws(() => fixture([], { ...item, approved: { ...approved, name: '../tag' } }))
})

const shopFile = 'TeleOS-Shop.xml'
const currentShop = { source, owner: '51', repository: '21', branch: repository.default_branch,
  commit: published, version: '1.3.0', policy: 'version' }
const shopBranch = [json(repository), json(ref)]

test('SHOP-04 public shop discovery uses its verified tree and exposes no package exports or rolling art', async () => {
  const { xml } = require('./public-gallery.cjs')
  const { seed } = require('../src/packages/gallery.cjs')
  const data = xml()
  const start = [...shopBranch, ...manifestReplies(data, tip, shopFile)]
  const { send, requests } = transport([...start, ...shopBranch])
  const reader = await shopSnapshot({ source }, null, send)
  assert.equal(reader.revision.commit, tip)
  assert.deepEqual(reader.discovered, { id: seed.id, policy: 'version' })
  assert.equal(reader.tag, undefined)
  assert.equal(reader.accepted, undefined)
  await assert.rejects(reader.gameFile(shopFile))
  await assert.rejects(reader.coverFile('art.png'))
  assert.deepEqual(await reader.file(shopFile, 262144), data)
  await reader.recheck()
  assert.equal(requests.length, 7)
  assert.ok(requests.every(q => q.hostname === 'api.github.com' && !q.headers.Authorization))
  assert.throws(() => updateRepository({ source, kind: 'shop' }, null, send))
  const changed = await shopSnapshot({ source }, null, transport([...start, json({ ...repository, id: 1 })]).send)
  await assert.rejects(changed.recheck())
})

test('SHOP-04 the accepted shop tree can be rebuilt only after checking owner, branch and ancestry', async () => {
  const options = { source, current: currentShop }
  const data = require('./public-gallery.cjs').xml()
  const { send, requests } = transport([...shopBranch, json(compare(tip, published)),
    ...manifestReplies(data, published, shopFile), ...shopBranch])
  const reader = await shopSnapshot(options, null, send)
  assert.equal(reader.accepted.revision.commit, published)
  assert.equal(reader.revision.commit, tip)
  assert.deepEqual(await reader.accepted.file(shopFile, 262144), data)
  assert.ok(requests[3].path.endsWith('/git/commits/' + published))
  await reader.recheck()
  for (const change of [{ branch: 'other' }, { source: source + 'x' }, { owner: '1' }, { repository: '22' },
    { commit: 'HEAD' }, { policy: 'release' }, { tag: { name: '1.3', commit: published } }]) {
    const attempt = transport(shopBranch)
    await assert.rejects(shopSnapshot({ source, current: { ...currentShop, ...change } }, null, attempt.send))
    assert.ok(attempt.requests.length <= 1)
  }
  const rewritten = [...shopBranch, json({ ...compare(tip, published), status: 'diverged' })]
  await assert.rejects(shopSnapshot(options, null, transport(rewritten).send))
  const stable = await shopSnapshot({ source, current: { ...currentShop, commit: tip } }, null,
    transport([...shopBranch, ...shopBranch]).send)
  await stable.recheck()
})

test('SHOP-04 a release shop selects and rechecks its stable tag and the previous approval', async () => {
  const name = 'v1.3.0'
  const data = Buffer.from(require('./public-gallery.cjs').xml().toString().replace(
    '</version>', '</version><updatePolicy>release</updatePolicy>'))
  const listing = json([{ tag_name: name, draft: false, prerelease: false, published_at: '2026-01-02T00:00:00Z' }])
  const at = sha => json({ ref: 'refs/tags/' + name, object: { type: 'commit', sha } })
  const stable = [listing, at(published), json(compare(tip, published))]
  const start = [...shopBranch, ...manifestReplies(data, tip, shopFile), ...stable,
    ...manifestReplies(data, published, shopFile)]
  for (const changed of [false, true]) {
    const end = changed ? [listing, at(tip)] : [...stable, ...shopBranch]
    const reader = await shopSnapshot({ source }, null, transport([...start, ...end]).send)
    assert.deepEqual(reader.tag, { name, commit: published })
    assert.equal(reader.head.commit, tip)
    assert.equal(reader.revision.commit, published)
    assert.deepEqual(await reader.file(shopFile, 262144), data)
    if (changed) await assert.rejects(reader.recheck())
    else await reader.recheck()
  }
  const current = { ...currentShop, policy: 'release', tag: { name, commit: published } }
  await assert.rejects(shopSnapshot({ source, current }, null, transport([...shopBranch, at(tip)]).send), /moved/)
  const again = transport([...shopBranch, at(published), listing, json(compare(tip, published)), at(tip)])
  const agreed = await shopSnapshot({ source, current }, null, again.send)
  await assert.rejects(agreed.recheck(), /moved/)
})

test('UPD-02 approved CLI use keeps public identity checks, request limits and redirect refusal', async () => {
  const { GitHubAccess } = require('../src/host/github-cli.cjs')
  const signal = new AbortController().signal
  const valid = [json(repository), json(ref), { value: bytes }]
  for (const replies of [valid, [json({ ...repository, private: true, visibility: 'private' })],
    [{ statusCode: 302, headers: { location: 'https://example.org/' }, value: bytes }],
    [{ value: Buffer.alloc(512 * 1024 + 1) }], [{ error: true }]]) {
    const { requests, send } = transport(replies)
    const access = new GitHubAccess(() => Buffer.from('mock-login\n'), send)
    await access.enable(signal)
    const pending = access.withRepository(source, access.approval, signal, (request, current) =>
      checkUpdate({ ...game, policy: 'commit' }, updateRepository(game, current, request), { signal: current }))
    if (replies === valid) {
      const result = await pending
      assert.equal(result.observation.commit, tip)
      assert.doesNotMatch(JSON.stringify(result), /mock-login/)
    } else {
      await assert.rejects(pending, error => error.message.startsWith('GitHub CLI access is unavailable') && !error.cause)
    }
    assert.equal(requests.length, replies.length)
    for (const req of requests) {
      assert.equal(req.headers.Authorization, 'Bearer mock-login')
      assert.equal(req.hostname, 'api.github.com')
      assert.match(req.path, /^\/repos\/example\/one(?:\/|$)/)
      assert.ok(req.signal.aborted)
    }
    access.disable()
  }
})

test('UPD-10 direct login uses only verified API blob IDs and never signs a shop request', async () => {
  const { GitHubAccess, signedReader } = require('../src/host/github-cli.cjs')
  const signal = new AbortController().signal
  const name = 'File with spaces.txt'
  const content = Buffer.from('verified')
  const tree = require('../src/checks/public-source.cjs').publicTree(new Map([['cartridge.xml', bytes], [name, content]]))
  const options = { kind: 'game', source }
  const replies = [json(repository), json(ref), json({ sha: tip, tree: { sha: tree.root } }),
    json({ sha: tree.root, tree: tree.entries(), truncated: false }), { value: bytes }]
  for (const reply of [{ value: content }, { value: Buffer.from('modified') },
    { value: content, statusCode: 302, headers: { location: 'https://raw.githubusercontent.com/example/one/' } }]) {
    const { send, requests } = transport([...replies, reply, json(repository), json(ref)])
    const login = new GitHubAccess(() => Buffer.from('fixture'), send)
    await login.enable(signal)
    let stale
    assert.equal(signedReader(send, source), false)
    await login.withRepository(source, login.approval, signal, async (reader, current) => {
      stale = reader
      assert.ok(signedReader(reader, source))
      assert.throws(() => signedReader(reader, source + '2'))
      await assert.rejects(shopSnapshot({ source }, current, reader))
      await assert.rejects(publicSnapshot({ source, kind: 'game', pin: tip }, current, reader))
      assert.equal(requests.length, 0)
      const selection = await repositorySnapshot(options, current, reader)
      await assert.rejects(selection.gameFile('unlisted'))
      if (reply.value === content && !reply.statusCode) {
        assert.deepEqual(await selection.gameFile(name), content)
        await selection.recheck()
        assert.equal(requests.length, 8)
      } else {
        await assert.rejects(selection.gameFile(name))
        assert.equal(requests.length, 6)
      }
    })
    assert.throws(() => signedReader(stale, source))
    assert.equal(requests[5].path, '/repos/example/one/git/blobs/' + tree.file(name).sha)
    assert.ok(requests.every(req => req.hostname === 'api.github.com' && req.headers.Authorization === 'Bearer fixture'))
  }
})

const privateRepo = { ...repository, private: true, visibility: 'private' }

async function directLogin(replies, run) {
  const { GitHubAccess } = require('../src/host/github-cli.cjs')
  const signal = new AbortController().signal
  const mock = transport(replies)
  const access = new GitHubAccess(() => Buffer.from('mock-access'), mock.send)
  await access.enable(signal)
  try {
    await access.withRepository(source, access.approval, signal, run)
    return mock.requests
  } finally {
    access.disable()
  }
}

test('UPD-10 only an explicitly authenticated direct import may discover a private source', async () => {
  const start = [json(privateRepo), json(ref), ...manifestReplies(bytes)]
  const options = { kind: 'game', source, authenticated: true }
  const missing = transport(start)
  await assert.rejects(repositorySnapshot(options, null, missing.send))
  assert.equal(missing.requests.length, 0)
  const anonymous = transport(start)
  await assert.rejects(repositorySnapshot({ source, kind: 'game' }, null, anonymous.send))
  assert.equal(anonymous.requests.length, 1)
  const requests = await directLogin([...start, json(privateRepo), json(ref)], async (send, signal) => {
    const reader = await repositorySnapshot(options, signal, send)
    assert.equal(reader.head.privateSource, true)
    assert.equal(reader.revision.privateSource, true)
    await reader.recheck()
  })
  assert.equal(requests.length, 7)
  assert.ok(requests.every(req => req.headers.Authorization === 'Bearer mock-access'))
  for (const metadata of [{ ...privateRepo, private: false }, { ...privateRepo, visibility: 'public' },
    { ...privateRepo, visibility: 'internal' }, { ...privateRepo, visibility: undefined },
    { ...privateRepo, disabled: true }, { ...privateRepo, full_name: 'example/two' }]) {
    const calls = await directLogin([json(metadata), ...start.slice(1)], async (send, signal) => {
      await assert.rejects(repositorySnapshot(options, signal, send))
    })
    assert.equal(calls.length, 1)
  }
  for (const [before, after] of [[privateRepo, repository], [repository, privateRepo]]) {
    const calls = await directLogin([json(before), ...start.slice(1), json(after), json(ref)], async (send, signal) => {
      const preview = await repositorySnapshot(options, signal, send)
      await assert.rejects(preview.recheck())
    })
    assert.equal(calls.length, 6)
  }
})

test('UPD-03 never issue an anonymous request for a known private source or follow changed visibility', async () => {
  const options = { kind: 'game', source, privateSource: true }
  const current = { ...game, ...options, branch: repository.default_branch, owner: '51', repository: '21', commit: published }
  const anonymous = transport([json(privateRepo), json(ref)])
  assert.throws(() => updateRepository(options, undefined, anonymous.send))
  await assert.rejects(repositorySnapshot({ source, kind: 'game', current }, null, anonymous.send))
  await assert.rejects(repositorySnapshot({ source, kind: 'game', current, authenticated: true }, null, anonymous.send))
  assert.equal(anonymous.requests.length, 0)
  const requests = await directLogin([json(privateRepo), json(ref), { value: bytes }], async (send, signal) => {
    const service = updateRepository(options, signal, send)
    const result = await checkUpdate({ ...current, policy: 'commit' }, service, { signal })
    assert.ok(result.release.privateSource)
    assert.equal(result.release.commit, tip)
    assert.doesNotMatch(JSON.stringify(result), /mock-access/)
  })
  assert.equal(requests.length, 3)
  for (const [privateSource, metadata] of [[true, repository], [undefined, privateRepo]]) {
    const calls = await directLogin([json(metadata), json(metadata)], async (send, signal) => {
      const service = updateRepository({ ...options, privateSource }, signal, send)
      await assert.rejects(service.select(source, current.branch))
      await assert.rejects(repositorySnapshot({ ...options, authenticated: true,
        current: { ...current, privateSource } }, signal, send))
    })
    assert.equal(calls.length, 2)
  }
})
