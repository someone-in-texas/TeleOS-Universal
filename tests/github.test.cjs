'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { checkUpdate } = require('../src/updates/check.cjs')
const { publicRepository } = require('../src/updates/github.cjs')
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
function fixture(replies, item = game, signal) {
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
  const reader = publicRepository(item, signal, send)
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
