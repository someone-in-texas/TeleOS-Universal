'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { seed } = require('../src/packages/gallery.cjs')
const { encodeHistory, readHistory, reconcileShop } = require('../src/updates/shop-history.cjs')
const { reviewStorefront, restoreStorefront, checkedRevision } = require('../src/updates/storefront.cjs')
const { address, market, remote, opened } = require('./storefront.cjs')
const { commit, pin, revised, manifest, image, source, game } = require('./public-gallery.cjs')

const check = (previous, options, extra) => reviewStorefront(address, { previous, ...remote(options), ...extra })
const changed = { commit: revised, xml: market({ version: '2' }) }

test('SHOP-04 names at the display limit survive storefront review and cache restoration', async () => {
  const name = 'e\u0301'.repeat(80)
  const xml = market({ transform: text => text.replace('Market', name) })
  const { cache, history, revision } = await reviewStorefront(address, remote({ xml }))
  assert.equal(revision.name, name)
  assert.equal(restoreStorefront({ revision, history }, cache.bytes).shop.name, name)
  for (const value of [name + 'x', 'a' + '\u0301'.repeat(160), '\u200bArcade', 'A\u200bB']) {
    assert.throws(() => checkedRevision({ ...revision, name: value }))
  }
})

test('SHOP-04 independent public catalogs recover from checked caches without borrowing Gallery identity', async () => {
  const api = remote()
  const next = await reviewStorefront(address, api)
  assert.deepEqual(api.reads, [manifest, 'art.png', 'shot.png'])
  assert.deepEqual(api.listings.requests, [])
  assert.equal(next.revision.name, 'Market')
  assert.deepEqual(api.checked, ['shop'])
  const { cache, history, revision } = next
  const record = encodeHistory(revision, history)
  assert.deepEqual(readHistory(revision, record.bytes, record.digest), history)
  assert.throws(() => readHistory({ ...revision, owner: '500' }, record.bytes, record.digest))
  assert.throws(() => readHistory(revision, record.bytes, cache.digest))
  assert.throws(() => restoreStorefront({ revision, history: [] }, cache.bytes))
  const saved = restoreStorefront(next, cache.bytes)
  assert.deepEqual(saved.shop, next.shop)
  assert.deepEqual(saved.xml, next.xml)
  for (const change of [{ name: 'Elsewhere' }, { id: 'other.store' }, { owner: '0' },
    { manifest: '0'.repeat(64) }, { contents: '1'.repeat(64) }, { policy: 'release' }, { version: '1.0.0' },
    { source: seed.source }, { repository: seed.repository }, { extra: false }]) {
    assert.throws(() => restoreStorefront({ revision: { ...revision, ...change }, history }, cache.bytes))
  }
  const copied = await opened({ xml: market({ transform: value => value.replace('example.market', seed.id) }) })
  assert.equal(copied.revision.id, seed.id)
  assert.equal(copied.revision.source, address)
  const denied = remote()
  for (const url of [seed.source, seed.source.toLowerCase(), address + '.git', address + '?redirect']) {
    await assert.rejects(reviewStorefront(url, denied))
  }
  assert.equal(denied.requests.length, 0)
  assert.throws(() => checkedRevision({ ...revision, tag: null }))
})

test('SHOP-04 recheck a public shop before activation and refuse mismatched IDs, policies or versions', async () => {
  const previous = await opened()
  const api = remote()
  assert.equal(await reviewStorefront(address, { previous, ...api, verify: true }), undefined)
  assert.deepEqual(api.reads, [])
  assert.deepEqual(api.checked, ['shop'])
  assert.equal(await check(previous, { commit: revised }), undefined)
  assert.equal((await check(previous, changed)).revision.version, '2')
  await assert.rejects(check(previous, changed, { verify: true }))
  for (const origin of [{ branch: 'dev' }, { owner: '44' }, { repository: '88' }, { source }]) {
    await assert.rejects(check(previous, { ...changed, origin }))
  }
  for (const options of [{ fail: 'shop' }, { image: image(98) }, { xml: market({ version: '0.9' }) },
    { xml: market({ version: '1.0+label' }) }, { xml: market({ version: '2', policy: 'commit' }) },
    { xml: market({ version: '2', transform: data => data.replace('example.market', 'different.shop') }) }]) {
    await assert.rejects(check(previous, { commit: revised, ...options }))
  }
  const wrong = remote({ discovered: { id: 'different.shop', policy: 'version' } })
  await assert.rejects(reviewStorefront(address, wrong))
  assert.deepEqual(wrong.reads, [manifest])
  await assert.rejects(check(previous, {}, { signal: AbortSignal.abort() }))
})

test('SHOP-10 recover missing public media at its exact revision or accept a verified later edition', async () => {
  const previous = await opened()
  const again = await check(previous, {}, { recover: true })
  assert.deepEqual(again.revision, previous.revision)
  const reads = []
  const accepted = async name => {
    reads.push(name)
    return remote().files.get(name)
  }
  const same = await check(previous, { commit: revised, accepted }, { recover: true })
  assert.deepEqual(reads, [manifest, 'art.png', 'shot.png'])
  assert.deepEqual(same.revision, previous.revision)
  await assert.rejects(check(previous, { commit: revised, accepted: async () => image(23) }, { recover: true }))
  const updated = await check(previous, changed, { recover: true })
  assert.equal(updated.revision.commit, revised)
  await assert.rejects(check(previous, { image: image(90) }, { recover: true }))
})

test('SHOP-10 a prior reader missed only the companion at an independently verified destination', async () => {
  const { publication } = require('./source-move.cjs')
  const original = publication()
  const previous = await opened({ xml: original.files.get(manifest), commit: revised })
  assert.equal(previous.revision.moves, undefined)
  const restored = await reviewStorefront(address, { previous, reader: original.reader, recover: true })
  assert.equal(restored.revision.commit, previous.revision.commit)
  assert.notEqual(restored.revision.contents, previous.revision.contents)
  assert.deepEqual(restored.history, previous.history)
  assert.ok(restored.revision.moves && !restored.sources.retired.length)
  assert.deepEqual(restoreStorefront(restored, restored.cache.bytes).sources, restored.sources)
  const tip = publication(undefined, { commit: 'e'.repeat(40) })
  const update = await reviewStorefront(address, { previous, reader: tip.reader })
  assert.deepEqual(update.revision, restored.revision)
  assert.deepEqual(update.sources, restored.sources)
  assert.equal(await reviewStorefront(address, { previous, reader: tip.reader, verify: true }), undefined)
  const damaged = { ...previous, revision: { ...previous.revision, contents: '1'.repeat(64) } }
  for (const prior of [damaged, { ...previous, history: [] }]) {
    await assert.rejects(reviewStorefront(address, { previous: prior, reader: original.reader, recover: true }))
  }
  const tampered = publication()
  tampered.files.set('art.png', image(20))
  await assert.rejects(reviewStorefront(address, { previous, reader: tampered.reader, recover: true }))
  const missing = async request => {
    const live = await tip.reader(request)
    const old = await remote({ commit: revised, xml: original.files.get(manifest) }).reader(request)
    return { ...live, accepted: old }
  }
  await assert.rejects(reviewStorefront(address, { previous, reader: missing }))
})

test('SHOP-04 release shops require exact stable tag evidence, commit shops can advance at the same version', async () => {
  const policy = 'release'
  const xml = market({ policy, version: '2.1+one' })
  const tag = { name: 'v2.1+one', commit }
  const previous = await opened({ xml, tag })
  assert.deepEqual(previous.revision.tag, tag)
  for (const bad of [undefined, { ...tag, name: 'v2.1+two' }, { ...tag, commit: revised }]) {
    await assert.rejects(opened({ xml, tag: bad }))
    await assert.rejects(check(previous, { xml, tag: bad }))
  }
  await assert.rejects(opened({ tag }))
  const live = await check(previous, { commit: revised, xml: market({ policy, version: '3' }),
    tag: { name: '3', commit: revised } })
  assert.equal(live.revision.version, '3')
  const daily = market({ policy: 'commit' })
  const next = await check(await opened({ xml: daily }), { commit: revised, xml: daily, image: image(67) })
  assert.equal(next.revision.commit, revised)
  assert.equal(next.revision.version, '1.0')
})

test('SHOP-04 retained source records reject identity changes and require approval before reading changed pins', async () => {
  const previous = await opened()
  const version = '2'
  const permit = item => item.repository === source
  const options = { commit: revised, xml: market({ version, target: revised }) }
  const api = remote(options)
  await assert.rejects(reviewStorefront(address, { previous, ...api }))
  assert.deepEqual(api.listings.requests, [])
  const updated = await reviewStorefront(address, { previous, ...api, permit })
  assert.equal(updated.history[0][3], revised)
  assert.equal(api.listings.requests[0].previous, pin)
  assert.deepEqual(api.listings.checked, ['game'])
  await assert.rejects(check(previous, { ...options, game: game('1', 'wrong.game') }, { permit }))
  const empty = market({ version, transform: value => value.replace(/<collection .+<\/collection>/, '') })
  const removed = await check(previous, { commit: revised, xml: empty })
  assert.deepEqual(removed.history, previous.history)
  for (const [from, to] of [['example.one', 'example.other'], ['owner="123"', 'owner="321"'],
    ['repository="456"', 'repository="777"'], [source, source + '-other']]) {
    const xml = market({ version: '3', transform: value => value.replace(from, to) })
    await assert.rejects(check(removed, { commit: '1'.repeat(40), xml }, { permit }))
  }
  const unpinned = market({ version, transform: value => value.replace(/<subdirectory>.*<\/commit>/, '') })
  // Changing the package path creates a distinct source and cannot take the original ID.
  await assert.rejects(check(previous, { commit: revised, xml: unpinned }))
  const rows = previous.history
  for (const invalid of [[rows[0], rows[0]], [['f'.repeat(64), 'game', 'example.other', pin, null, null, null]],
    [[...rows[0].slice(0, 6), null]], new Array(4097)]) {
    assert.throws(() => reconcileShop(previous.shop, invalid))
  }
})

test('SHOP-12 access gates, unpinned repositories and incomplete identities are inert during discovery', async () => {
  const stripped = value => value.replace(/<subdirectory>.*<\/subdirectory>/, '')
  const unpin = value => stripped(value).replace(/<commit>.*<\/commit>/, '')
  const prior = await opened({ xml: market({ transform: stripped }) })
  const inactive = await check(prior, { commit: revised, xml: market({ version: '2', transform: unpin }) })
  assert.equal(inactive.history[0][3], null)
  assert.equal(inactive.history[0][4], pin)
  const next = remote({ commit: '3'.repeat(40), xml: market({ version: '3', target: revised, transform: stripped }) })
  await assert.rejects(reviewStorefront(address, { ...next, previous: inactive }))
  assert.equal(next.listings.requests.length, 0)
  const fields = '<access type="account" url="https://example.org/login"/>'
  const result = await opened({ xml: market({ fields }) })
  assert.equal(result.shop.entries[0].access.type, 'account')
  for (const transform of [value => value.replace(/<identity [^>]+>/, ''), value => value]) {
    const api = remote({ commit: revised, xml: market({ version: '2', target: revised, fields, transform }) })
    await assert.rejects(reviewStorefront(address, { previous: result, ...api, permit: () => true }))
    assert.deepEqual(api.listings.requests, [])
  }
})
