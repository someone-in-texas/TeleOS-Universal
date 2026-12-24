'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { resolvePreview, loadPreview, previewKey, encodePreview, decodePreview } = require('../src/updates/preview.cjs')
const { repository, source, commit, next } = require('./repository.cjs')
const { item, previewSource } = require('./preview-source.cjs')
const { game } = require('./public-gallery.cjs')

const unbound = { repository: source, kind: 'game' }
const options = api => ({ ...api.settings, repositories: api.settings.reader })
const check = (spec, api) => resolvePreview(spec, options(api))

test('SHOP-04 bind missing IDs to one pinned manifest and verify declared owner and repository constraints', async () => {
  for (const listing of [{ ...unbound, commit }, { ...unbound, commit, identity: item.identity },
    { ...unbound, commit, expectedID: item.expectedID }]) {
    const api = repository()
    const { spec, preview } = await check(listing, api)
    assert.deepEqual(spec.identity, item.identity)
    assert.equal(spec.expectedID, item.expectedID)
    assert.equal(spec.commit, commit)
    assert.equal(spec.rolling, undefined)
    assert.equal(preview.info.title, 'Example')
    assert.equal(api.requests.length, 1)
    assert.equal(api.requests[0].pin, commit)
    assert.ok(api.reads.every(path => path === 'cartridge.xml'))
    assert.deepEqual(api.transfers, [])
  }
  const source = previewSource()
  const { preview } = await resolvePreview({ ...item, identity: undefined },
    { ...source, signal: new AbortController().signal })
  assert.equal(preview.pictures.length, 1)
  assert.equal(preview.log, 'New game')
  assert.ok(!source.reads.includes('Game/site/index.html'))
})

test('SHOP-16 preview an unpinned repository without confusing its cache with an authored pin', async () => {
  for (const controller of [false, true]) {
    const api = repository({ controller })
    const { spec, preview } = await check({ ...unbound, kind: api.item.kind }, api)
    assert.equal(spec.rolling, true)
    assert.equal(spec.commit, commit)
    assert.deepEqual(spec.identity, item.identity)
    assert.equal(preview.release.id, spec.expectedID)
    assert.equal(preview.release.upstream, 'https://github.com/example/elsewhere')
    assert.deepEqual(api.requests, [{ source, kind: spec.kind, current: undefined }])
    assert.deepEqual(api.reads, [api.name])
    assert.deepEqual(api.transfers, [])
    const { bytes, digest } = encodePreview(preview)
    const restored = decodePreview(spec, bytes, digest)
    assert.deepEqual(restored.release, preview.release)
    assert.deepEqual(encodePreview(restored), { bytes, digest })
    const fixed = { ...spec, rolling: false }
    assert.notEqual(previewKey(spec), previewKey(fixed))
    assert.throws(() => decodePreview(fixed, bytes, digest))
    await assert.rejects(loadPreview(spec, api.settings))
    assert.equal(api.requests.length, 1)
  }
  const legacy = repository({ manifest: Buffer.from(game().toString().replace(/<version>.*<\/version>/, '')) })
  assert.equal((await check(unbound, legacy)).preview.release.version, undefined)
})

test('SHOP-04 use the verified published version and reject changed identities, tags, missing pages and cancellation', async () => {
  const policy = '<updatePolicy>release</updatePolicy>'
  const published = { head: { commit: next }, tag: { name: 'v1.0', commit },
    manifest: game('1.0', 'example.one', policy), discovered: game('2.0', 'example.one', policy) }
  const { spec, preview } = await check(unbound, repository(published))
  assert.equal(spec.commit, commit)
  assert.equal(preview.info.version, '1.0')
  assert.deepEqual(preview.release.tag, published.tag)
  for (const change of [{ tag: { name: 'v1.0', commit: next } }, { tag: undefined },
    { discovered: game('2', 'other.game', policy) }, { manifest: game('1.0') },
    { recheck: stop => stop.abort() }]) {
    await assert.rejects(check(unbound, repository({ ...published, ...change })))
  }
  const absent = repository()
  absent.files.delete('index.html')
  await assert.rejects(check(unbound, absent))
  for (const pin of [commit, undefined]) {
    for (const change of [{ expectedID: 'other.game' }, { identity: { owner: '123', repository: '333' } },
      { identity: { owner: '100', repository: '456' } }]) {
      await assert.rejects(check({ ...unbound, commit: pin, ...change }, repository()))
    }
  }
  const api = repository()
  for (const change of [{ access: {} }, { folder: 'Local' }, { commit: '0'.repeat(40) },
    { subdirectory: 'Unreviewed' }, { rolling: true }, { kind: 'system' }]) {
    await assert.rejects(check({ ...unbound, ...change }, api))
  }
  api.stop.abort()
  await assert.rejects(check(unbound, api))
  assert.deepEqual(api.requests, [])
})
