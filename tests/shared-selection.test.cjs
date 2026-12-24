'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { selection } = require('./shared-selection.cjs')
const { repository, commit, next, source } = require('./repository.cjs')
const { game } = require('./public-gallery.cjs')
const { inspectRepository, claimExport } = require('../src/updates/public-package.cjs')
const { reviewRepository, sharedSelection } = require('../src/updates/repository.cjs')
const { exportReceipt } = require('../src/updates/receipts.cjs')
const { activateExport } = require('../src/runtime/public-install.cjs')

for (const controller of [false, true]) {
  test('UPD-04 the first managed ' + (controller ? 'controller' : 'game') +
    ' review matches the observed source and installed policy', async t => {
    const h = await selection(t, controller)
    const { shared, api, original, item } = h
    assert.equal(shared.current.id, original.id)
    assert.equal(shared.current.source, item.source)
    assert.equal(shared.current.policy, original.policy)
    assert.equal(shared.expected.commit, next)
    const plan = await h.inspect()
    assert.deepEqual(api.transfers, [])
    assert.equal(plan.release.upstream, 'https://github.com/example/fly-unrelated')
    assert.equal(plan.release.source, item.source)
    assert.equal(plan.shared, shared)
    assert.equal(plan.release.commit, next)
    assert.deepEqual(api.requests, [{ ...item, current: { ...item, policy: original.policy } }])
    const event = h.event(plan)
    const review = reviewRepository(event)
    assert.equal(review.channel, 'repository')
    assert.equal(review.kind, original.kind)
    const record = exportReceipt(event, controller ? plan.release.digest : '8'.repeat(64))
    assert.equal(record.selection, original.policy ?? null)
    assert.equal(record.source, item.source)
    assert.equal(record.shopKey, undefined)
    const product = await h.receive(plan)
    assert.equal(product.plan.shared, shared)
    assert.deepEqual(api.transfers, controller ? [] : ['NOTICE', 'index.html'])
    await assert.rejects(activateExport(product, event, { library: h.library }))
    assert.throws(() => claimExport(product))
  })
}

test('UPD-02 a notice, another selection or a changed release cannot silently choose a transfer', async t => {
  const h = await selection(t)
  const { original, shared, software, item, api } = h
  const plan = await h.inspect()
  const event = h.event(plan)
  const copy = structuredClone(shared)
  await assert.rejects(h.inspect({ shared: copy }))
  assert.throws(() => reviewRepository({ ...event, shared: copy }))
  await assert.rejects(h.receive(plan, { shared: software.shared(original) }))
  await assert.rejects(h.receive(plan, { shared: undefined }))
  await assert.rejects(h.inspect({ upgrade: { installed: {} } }))
  await assert.rejects(inspectRepository({ ...item, source }, h.settings))
  assert.equal(api.requests.length, 1)
  for (const change of [{ owner: '234' }, { repository: '772' }, { branch: 'other' }, { commit },
    { source: item.source + 's' }]) {
    const moved = h.service({ revision: change })
    await assert.rejects(h.receive(plan, moved.settings))
    assert.deepEqual(moved.transfers, [])
  }
  for (const change of [{ id: 'example.other' }, { version: '3' }, { minimum: '0.0.0' },
    { policy: 'commit' }, { network: 'https' }, { commit: '7'.repeat(40), head: '7'.repeat(40) }]) {
    assert.throws(() => reviewRepository({ ...event, release: { ...event.release, ...change } }))
  }
  const { pending, origin } = software.detail(original)
  for (const change of [{ upstream: undefined }, { direct: 'a'.repeat(64) }, { commit },
    { pin: {} }, { expectsPin: true }, { xmlOnly: true }, { binding: 'unverified' }]) {
    assert.throws(() => sharedSelection({ ...original, ...change }, { origin }, pending))
  }
  assert.deepEqual(api.transfers, [])
  software.refresh()
  assert.equal(software.shared(original), undefined)
})

test('UPD-06 preserve the observed commit baseline, legacy version order and published tag through first adoption', async () => {
  const manifest = game('1.0')
  const api = repository({ manifest, revision: { commit: next } })
  const rev = api.revision
  const current = { source, upstream: source, id: 'example.one', kind: 'game', digest: '3'.repeat(64),
    network: 'offline', policy: 'commit', version: '1.0', binding: '8'.repeat(64) }
  const pending = { network: 'offline', commit: next, version: '1.0' }
  const origin = { branch: rev.branch, repository: rev.repository, owner: rev.owner }
  const observed = { ...origin, source, commit, kind: current.kind, id: current.id, installedDigest: current.digest }
  const first = await inspectRepository(api.item, api.settings)
  const shared = sharedSelection({ ...current, digest: first.release.digest },
    { origin, observed: { ...observed, installedDigest: first.release.digest } }, pending)
  const plan = await inspectRepository(api.item, { ...api.settings, shared })
  assert.equal(plan.shared.current.commit, commit)
  assert.equal(plan.release.digest, plan.shared.current.digest)
  const same = sharedSelection({ ...current, digest: first.release.digest }, { origin }, pending)
  await assert.rejects(inspectRepository(api.item, { ...api.settings, shared: same }))
  for (const [version, eligible] of [['demo 2', true], ['demo 11', false]]) {
    const legacy = repository({ manifest: game('demo 10'), revision: { commit: next } })
    const shared = sharedSelection({ ...current, version, policy: undefined }, { origin }, { ...pending, version: 'demo 10' })
    const result = inspectRepository(legacy.item, { ...legacy.settings, shared })
    if (eligible) await result
    else await assert.rejects(result)
  }
  const tag = { name: 'v2.0', commit: next }
  const published = repository({ manifest: game('2.0'), revision: { commit: next }, tag })
  const evidence = { origin, observed: { ...observed, commit: next, tag } }
  const item = { ...current, policy: 'release' }
  const notice = { ...pending, version: '2.0' }
  const chosen = sharedSelection(item, evidence, notice)
  const result = await inspectRepository(published.item, { ...published.settings, shared: chosen })
  const event = { ...published.event(result), shared: chosen }
  assert.equal(exportReceipt(event, '9'.repeat(64)).selection, 'release')
  assert.throws(() => sharedSelection(item, { origin }, notice))
  assert.throws(() => sharedSelection(item, evidence, { ...notice, commit }))
  assert.throws(() => reviewRepository({ ...event, release: { ...result.release, tag: { name: '2.0', commit: next } } }))
})
