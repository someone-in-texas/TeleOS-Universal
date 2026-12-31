'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { seed } = require('../src/packages/gallery.cjs')
const { refreshGallery, encodeGallery, decodeGallery } = require('../src/updates/gallery.cjs')
const { baseline, previous, manifest, source, pin, commit, revised, xml, game, image, publicFiles } =
  require('./public-gallery.cjs')

test('SHOP-04 exact live Gallery revision skips downloads and repeats the source check', async () => {
  const api = publicFiles({ commit: previous.revision.commit })
  assert.equal(await refreshGallery(previous, api), undefined)
  assert.deepEqual(api.reads, [])
  assert.deepEqual(api.checked, ['shop'])
  assert.deepEqual(api.requests, [{ source: seed.source, owner: seed.owner, repository: seed.repository,
    branch: seed.branch, previous: previous.revision.commit, kind: 'shop' }])
})

test('SHOP-04 a higher free catalog reads declared shop media once and no package content', async () => {
  const api = publicFiles()
  const next = await refreshGallery(previous, api)
  assert.deepEqual(api.reads, [manifest, 'art.png', 'shot.png'])
  assert.equal(next.revision.commit, commit)
  assert.equal(next.revision.version, '1.3.0')
  assert.equal(next.history.length, 1)
  assert.equal(next.history[0][3], pin)
  const unchanged = publicFiles({ commit: revised })
  assert.equal(await refreshGallery(next, unchanged), undefined)
  assert.deepEqual(unchanged.checked, ['shop'])
  await assert.rejects(refreshGallery(next, publicFiles({ commit: revised, image: image(0) })))
  for (const version of ['1.2.0', '1.3.0', '1.3.0+build']) {
    const bad = publicFiles({ commit: revised, xml: xml(version, revised) })
    await assert.rejects(refreshGallery(next, bad))
    assert.deepEqual(bad.reads, [manifest])
  }
  assert.equal(next.revision.commit, commit)
})

test('SHOP-04 an existing pin needs separate permission, matching package and unchanged public revisions', async () => {
  const current = baseline()
  const next = xml('1.4.0', revised)
  const permit = item => item.repository === source
  const denied = publicFiles({ xml: next })
  await assert.rejects(refreshGallery(current, denied))
  assert.equal(denied.requests.length, 1)
  assert.deepEqual(denied.reads, [manifest])
  const active = publicFiles({ xml: next })
  const updated = await refreshGallery(current, { ...active, permit })
  assert.equal(updated.history[0][3], revised)
  assert.deepEqual(active.requests[1], { source, owner: '123', repository: '456', kind: 'game',
    pin: revised, previous: pin })
  assert.deepEqual(active.reads, [manifest, 'art.png', 'shot.png', 'Test Game/cartridge.xml'])
  assert.deepEqual(active.checked, ['game', 'shop'])
  for (const patch of [
    { package: { owner: '1234' } }, { package: { repository: '457' } }, { package: { commit: pin } },
    { game: game('new') }, { game: game('2', 'other.id') }, { missingPage: true }, { fail: 'game' }, { fail: 'shop' },
    { game: game('1', 'example.one', '<updatePolicy>release</updatePolicy>') }
  ]) {
    await assert.rejects(refreshGallery(current, { ...publicFiles({ ...patch, xml: next }), permit }))
    assert.equal(current.history[0][3], pin)
  }
  const publish = publicFiles({ xml: next, game: game('1', 'example.one', '<updatePolicy>release</updatePolicy>'),
    published: { name: 'v1', commit: revised } })
  assert.equal((await refreshGallery(current, { ...publish, permit })).history[0][3], revised)
})

test('SHOP-04 cancel, gated listing, substituted identity, invalid media or late movement leaves prior data intact', async () => {
  const current = baseline()
  const before = structuredClone(current)
  const stop = new AbortController()
  const fake = publicFiles({ observe: name => { if (name === manifest) stop.abort() } })
  await assert.rejects(refreshGallery(current, { ...fake, signal: stop.signal }), { name: 'AbortError' })
  assert.deepEqual(fake.reads, [manifest])
  for (const patch of [
    { xml: xml('1.4.0', pin, '<access type="purchase" url="https://example.org/buy"/>') },
    { origin: { source: 'https://github.com/example/copy' } }, { origin: { owner: '2' } },
    { origin: { branch: 'elsewhere' } }, { image: Buffer.from('not an image') }, { fail: 'shop' }
  ]) {
    await assert.rejects(refreshGallery(current, publicFiles(patch)))
    assert.deepEqual(current, before)
  }
})

test('SHOP-04 cache recovery checks the independent host digest, source history, exact selection and media', async () => {
  const next = await refreshGallery(previous, publicFiles())
  const { digest, bytes } = encodeGallery(next)
  assert.deepEqual(decodeGallery(bytes, digest, next.revision), next)
  assert.throws(() => decodeGallery(bytes, digest, seed))
  assert.throws(() => decodeGallery(bytes, '1'.repeat(64), next.revision))
  for (const change of [
    data => { data.history = [] }, data => { data.history[0][3] = revised },
    data => data.entries.pop(), data => data.entries.push(['extra', 'YQ==']),
    data => { data.entries[2][1] = image(1).toString('base64') },
    data => { data.entries[0][1] = xml('1.5.0').toString('base64') },
    data => { data.revision.owner = '123' }
  ]) {
    const value = JSON.parse(bytes)
    change(value)
    const bad = Buffer.from(JSON.stringify(value))
    const hash = createHash('sha256').update(bad).digest('hex')
    assert.throws(() => decodeGallery(bad, hash, next.revision))
  }
})

test('SHOP-11 a manual Gallery review and confirmation both start from the shipped branch and seed', async () => {
  const { reviewGallery, confirmGallery } = require('../src/updates/gallery.cjs')
  const api = publicFiles()
  const next = await reviewGallery(api)
  assert.equal(next.tip, commit)
  assert.equal(next.shop.name, 'Test Gallery')
  assert.equal(next.revision.owner, seed.owner)
  assert.equal(next.revision.repository, seed.repository)
  await confirmGallery(next.tip, api)
  assert.deepEqual(api.checked, ['shop', 'shop'])
  assert.deepEqual(api.reads, [manifest, 'art.png', 'shot.png'])
  assert.deepEqual(api.requests, Array(2).fill({ source: seed.source, owner: seed.owner, repository: seed.repository,
    branch: seed.branch, previous: seed.commit, kind: 'shop' }))
  for (const bad of [{ origin: { owner: '77' } }, { fail: 'shop' }, { origin: { tag: 'v1' } },
    { origin: { source } }, { origin: { repository: '321' } }, { origin: { branch: 'copy' } }]) {
    await assert.rejects(reviewGallery(publicFiles(bad)))
    await assert.rejects(confirmGallery(next.tip, publicFiles(bad)))
  }
  await assert.rejects(confirmGallery(next.tip, publicFiles({ commit: revised })))
  for (const bad of [{ commit: seed.commit }, { xml: xml('1.1.0') }, { xml: xml(seed.version) },
    { xml: xml('1.4.0', pin, '<access type="purchase" url="https://example.org/buy"/>') }]) {
    const invalid = publicFiles(bad)
    await assert.rejects(reviewGallery(invalid))
    assert.deepEqual(invalid.reads, [manifest])
  }
})
