'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { previewKey, renderPreview, loadPreview } = require('../src/updates/preview.cjs')
const { previewSource, item, game, change } = require('./preview-source.cjs')
const { pin, revised, image } = require('./public-gallery.cjs')

test('SHOP-16 only a cover can use a different commit, and shelf previews do not read the runtime or log', async () => {
  const source = previewSource()
  const card = await loadPreview(item, source)
  assert.equal(card.release.commit, pin)
  assert.equal(card.info.title, 'One')
  assert.equal(card.detail.maxPlayers, 3)
  assert.equal(card.detail.age, 7)
  assert.deepEqual(card.detail.requirements, ['Controller'])
  assert.deepEqual(card.artwork.bytes, image(3))
  assert.deepEqual(card.pictures, [])
  assert.equal(card.record.head, revised)
  assert.deepEqual(source.checks, ['Game/site/index.html', 'Game/site/log.html', 'Game/first.png', 'Game/one.png', 'recheck'])
  assert.deepEqual(source.reads, ['Game/cartridge.xml', 'Game/one.png'])
  assert.deepEqual(source.artwork, ['Game/cartridge.xml', 'Game/one.png'])
  const again = previewSource()
  const detail = await loadPreview(item, { ...again, details: true, previous: card })
  assert.deepEqual(again.artwork, [])
  assert.equal(detail.log, 'New game')
  assert.deepEqual(detail.pictures[0].image.bytes, image(2))
  assert.equal(detail.pictures[0].caption, 'A round')
  assert.equal(detail.release.commit, pin)
  assert.ok(!again.reads.includes('Game/site/index.html'))
  const refresh = await loadPreview(item, { ...previewSource(), previous: detail })
  assert.deepEqual(refresh.pictures, detail.pictures)
  assert.equal(refresh.record.details, detail.record.details)
  assert.equal(refresh.log, detail.log)
})

test('SHOP-03 honor curated paths, gallery stills and override covers over package art', async () => {
  const frames = [{ src: 'screen.png', caption: 'Curated' }]
  for (const source of ['shop', 'repository']) {
    const api = previewSource()
    const result = await loadPreview({ ...item, cover: { ...item.cover, mode: 'override' },
      screenshots: { source, frames }, previews: undefined }, { ...api, details: true })
    assert.equal(result.pictures.length, source === 'shop' ? 0 : 1)
    assert.deepEqual(api.artwork, [])
    assert.ok(!api.reads.includes('Game/photo.png'))
    assert.equal(api.reads.includes('screen.png'), source === 'repository')
    if (source !== 'shop') assert.equal(result.pictures[0].caption, 'Curated')
  }
  const api = previewSource({ head: { commit: pin } })
  api.files.set('Game/cartridge.xml', change(game, /<shopListing>.*<\/shopListing>/, ''))
  const card = await loadPreview(item, { ...api, details: true })
  assert.deepEqual(card.pictures[0].image.bytes, image(4))
  assert.equal(card.pictures[0].caption, 'Legacy')
  assert.deepEqual(card.artwork.bytes, image(0))
  assert.deepEqual(api.artwork, [])
})

test('SHOP-16 a broken branch image, changed identity or missing log leaves the pinned edition usable', async () => {
  for (const change of [{}, { owner: '124' }, { branch: 'next' }]) {
    const api = previewSource({ head: change })
    api.latest.set('Game/one.png', Buffer.from('invalid'))
    api.files.set('Game/site/log.html', Buffer.alloc(131073, 65))
    const card = await loadPreview(item, { ...api, details: true })
    assert.deepEqual(card.artwork.bytes, image(1))
    assert.equal(card.log, undefined)
    assert.equal(card.record.date, 0)
  }
  const previous = await loadPreview(item, previewSource())
  const fresh = previewSource({ head: { commit: 'c'.repeat(40) } })
  fresh.latest.set('Game/cartridge.xml', change(game, 'example.one', 'example.two'))
  const next = await loadPreview(item, { ...fresh, previous })
  assert.equal(next.record.date, previous.record.date)
  assert.deepEqual(next.artwork.bytes, image(3))
  assert.deepEqual(fresh.artwork, ['Game/cartridge.xml'])
})

test('SHOP-03 a mismatched pin, manifest, identity, receipt, date or path cannot supply cached details', async () => {
  const { record } = await loadPreview(item, { ...previewSource(), details: true })
  const full = 'e\u0301'.repeat(4000)
  assert.equal(renderPreview(item, { ...record, log: full }).log, full)
  for (const log of [full + 'x', '👍🏽'.repeat(2001), '\u200b', 'a\u2028b', '\ud800']) {
    assert.throws(() => renderPreview(item, { ...record, log }))
  }
  for (const change of [{ commit: revised }, { subdirectory: 'game' }, { identity: { ...item.identity, owner: '1' } },
    { expectedID: 'example.two' }, { previews: [] }, { access: {} }, { folder: 'here' }]) {
    assert.throws(() => renderPreview({ ...item, ...change }, record))
  }
  for (const patch of [{ release: { ...record.release, name: 'Other' } }, { date: Date.now() + 600000 },
    { details: -1 }, { manifest: change(record.manifest, '1.3', '1.4') }, { head: pin },
    { images: [] }, { log: '\u202etext' }, { icon: undefined }, { cover: Buffer.alloc(5) }]) {
    assert.throws(() => renderPreview(item, { ...record, ...patch }))
  }
  assert.throws(() => previewKey({ ...item, commit: '0'.repeat(40) }))
})

test('SHOP-03 reject missing declared files, changed tags or bad pictures, including on cancellation', async () => {
  for (const file of ['Game/site/index.html', 'Game/site/log.html', 'Game/first.png', 'Game/one.png', 'Game/photo.png']) {
    const api = previewSource()
    api.files.delete(file)
    await assert.rejects(loadPreview(item, { ...api, details: true }))
  }
  const api = previewSource()
  api.files.set('Game/cartridge.xml', change(game, 'log.html', 'INDEX.HTML'))
  await assert.rejects(loadPreview(item, api))
  const release = change(game, '<title>', '<updatePolicy>release</updatePolicy><title>')
  for (const tag of [{ name: '1.3', commit: revised }, { name: 'v1.3+1', commit: pin }, undefined]) {
    const fake = previewSource({ published: tag })
    fake.files.set('Game/cartridge.xml', release)
    await assert.rejects(loadPreview(item, fake))
  }
  const valid = previewSource({ published: { name: 'v1.3', commit: pin } })
  valid.files.set('Game/cartridge.xml', release)
  assert.equal((await loadPreview(item, valid)).release.tag.name, 'v1.3')
  const moved = previewSource({ recheck() { throw new Error('Moved') } })
  await assert.rejects(loadPreview(item, moved), /Moved/)
  const stop = new AbortController()
  await assert.rejects(loadPreview(item, { ...previewSource({ recheck() { stop.abort() } }),
    signal: stop.signal }), { name: 'AbortError' })
})

test('SHOP-03 a pinned controller only supplies a declarative mapping and declared stills', async () => {
  const api = previewSource({ head: { commit: pin } })
  const bytes = Buffer.from('<controller id="example.pad" version="1" name="Pad" layout="standard" schema="1" ' +
    'driver="gamecontroller"><match vendor="Test Pad"/><shopListing><developer>Test</developer>' +
    '<screenshot src="photo.png" caption="Pad"/></shopListing></controller>')
  api.files.set('Game/Controller.xml', bytes)
  const card = await loadPreview({ ...item, kind: 'controller', expectedID: 'example.pad' }, { ...api, details: true })
  assert.equal(card.detail.driver, 'gamecontroller')
  assert.equal(card.detail.developer, 'Test')
  assert.equal(card.pictures[0].caption, 'Pad')
  assert.deepEqual(api.reads, ['Game/Controller.xml', 'Game/photo.png'])
})

test('SHOP-03 restoring a preview requires the stored digest and same presentation', async () => {
  const { encodePreview, decodePreview } = require('../src/updates/preview.cjs')
  const { createHash } = require('node:crypto')
  for (const details of [false, true]) {
    const first = await loadPreview(item, { ...previewSource(), details })
    const { bytes, digest } = encodePreview(first)
    assert.deepEqual(decodePreview(item, bytes, digest), first)
    assert.throws(() => decodePreview({ ...item, commit: revised }, bytes, digest))
    assert.throws(() => decodePreview(item, Buffer.concat([bytes, Buffer.from(' ')]), digest))
    const raw = JSON.parse(bytes)
    assert.equal(raw.log, details ? 'New game' : undefined)
    assert.doesNotMatch(bytes.toString(), /https:|script|index\.html/)
    for (const edit of [{ icon: raw.icon + '\n' }, { tag: {} }, { format: 2 }, { manifest: raw.icon },
      { images: [raw.manifest] }, { branch: '..' }]) {
      const bad = Buffer.from(JSON.stringify({ ...raw, ...edit }))
      assert.throws(() => decodePreview(item, bad, createHash('sha256').update(bad).digest('hex')))
    }
  }
})
