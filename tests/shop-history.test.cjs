'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { rememberListing, reconcileShop, encodeHistory, readHistory } = require('../src/updates/shop-history.cjs')
const { catalog } = require('../src/packages/catalog.cjs')
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { source, game, pin, revised } = require('./public-gallery.cjs')
const { first, market } = require('./storefront.cjs')

const pending = catalog(market({ transform: xml => xml.replace(' id="example.one"', '')
  .replace(/<identity .*<\/commit>/, '') }))
const item = pending.entries[0]
const start = reconcileShop(pending).history
const release = { source, owner: '51', repository: '73', branch: 'trunk', commit: pin, ...releaseInfo('game', game()) }

test('SHOP-04 learn an omitted ID for one source and retain it through withdrawal, reopening and a new pin', () => {
  assert.equal(item.expectedID, undefined)
  assert.equal(item.identity, undefined)
  assert.equal(start[0][2], null)
  const history = rememberListing(start, item, release)
  assert.ok(Object.isFrozen(history[0][7]))
  assert.deepEqual(history[0].slice(2), ['example.one', null, null, '51', '73',
    ['trunk', pin, release.digest, null]])
  assert.equal(start[0][2], null)
  const removed = reconcileShop({ entries: [] }, history).history
  for (const rows of [start, removed]) {
    const { bytes, digest } = encodeHistory(first, rows)
    assert.equal(JSON.parse(bytes).format, rows === start ? 1 : 2)
    const restored = readHistory(first, bytes, digest)
    assert.deepEqual(reconcileShop(pending, restored, true).history, rows)
    const wrong = Buffer.from(bytes.toString().replace(/"format":[12]/, '"format":3'))
    assert.throws(() => readHistory(first, wrong, createHash('sha256').update(wrong).digest('hex')))
  }
  const { changed, history: next } = reconcileShop({ entries: [{ ...item, commit: revised }] }, removed)
  const effective = changed[0].item
  assert.equal(effective.expectedID, 'example.one')
  assert.deepEqual(effective.identity, { owner: '51', repository: '73' })
  assert.throws(() => rememberListing(next, effective, release))
  const updated = rememberListing(next, effective, { ...release, commit: revised })
  assert.equal(updated[0][7][1], revised)
  for (const change of [{ kind: 'controller' }, { identity: { owner: '55', repository: '73' } },
    { expectedID: 'other.game' }, { sourceKey: 'other', packageID: release.id }]) {
    assert.throws(() => reconcileShop({ entries: [{ ...item, ...change }] }, removed))
  }
})

test('SHOP-04 a repeated tag, branch or revision must agree with the previous review', () => {
  const published = { ...release, policy: 'release', tag: { name: 'v1.0.0', commit: pin } }
  const history = rememberListing(start, item, published)
  assert.deepEqual(rememberListing(history, item, published), history)
  for (const change of [{ id: 'example.another' }, { source: source + '-other' }, { kind: 'controller' },
    { subdirectory: 'Other' }, { owner: '63' }, { repository: '89' }, { branch: 'main' },
    { digest: 'c'.repeat(64) }, { tag: undefined }, { tag: { name: '1', commit: pin } },
    { commit: revised, tag: { name: 'v1.0.0', commit: revised } }]) {
    assert.throws(() => rememberListing(history, item, { ...published, ...change }))
  }
  assert.throws(() => rememberListing(history, { ...item, access: { type: 'account' } }, published))
  const next = { ...published, commit: revised, version: '2', tag: { name: 'v2', commit: revised } }
  assert.equal(rememberListing(history, item, next)[0][7][3], 'v2')
  for (const bad of [null, [], ['trunk', 'HEAD', release.digest, null], ['..', pin, release.digest, null],
    ['trunk', pin, 'bad', null], ['trunk', pin, release.digest, 'v1-beta'], [...history[0][7], 'extra']]) {
    assert.throws(() => encodeHistory(first, [[...history[0].slice(0, 7), bad]]))
  }
})

test('SHOP-04 each learned ID remains exclusive to one package source', () => {
  const other = { ...item, sourceKey: item.sourceKey + '-other', repository: source + '-other' }
  const rows = reconcileShop({ entries: [item, other] }).history
  const accepted = rememberListing(rows, item, release)
  assert.throws(() => rememberListing(accepted, other, { ...release, source: other.repository }))
  assert.equal(accepted[1][2], null)
})
