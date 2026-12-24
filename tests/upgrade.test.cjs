'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { exported } = require('./activate.cjs')
const { updateSource } = require('./upgrade.cjs')
const { game, pin } = require('./public-gallery.cjs')
const { reviewPin, IndividualApprovals } = require('../src/updates/approvals.cjs')
const { receiptKey, exportReceipt } = require('../src/updates/receipts.cjs')
const { inspectPackage, receivePackage } = require('../src/updates/public-package.cjs')

for (const controller of [false, true]) {
  const kind = controller ? 'controller' : 'game'
  test('UPD-08 review a higher pinned ' + kind + ' on its original channel only', async t => {
    const h = await exported(t, controller)
    const installed = await h.install()
    const api = updateSource(h, installed)
    const { plan, event, download } = await api.request()
    const review = reviewPin(event, installed)
    assert.equal(plan.replacing, receiptKey(installed))
    assert.equal(plan.release.version, controller ? '1.3' : '2.0')
    const permissions = new IndividualApprovals()
    permissions.enable(event.revision)
    assert.throws(() => permissions.approve(review))
    assert.ok(!permissions.allows(review))
    for (const req of api.requests) {
      assert.equal(req.previous, pin)
      assert.equal(req.branch, installed.branch)
      assert.equal(req.pin, api.spec.commit)
    }
    assert.equal(api.requests.length, 2)
    assert.equal(api.transfers.length, controller ? 0 : 3)
    const first = { ...api, upgrade: undefined }
    await assert.rejects(receivePackage(api.spec, plan, first))
    assert.equal(api.transfers.length, controller ? 0 : 3)
    await assert.rejects(h.install({}, download, event))
    assert.notEqual(review.fingerprint, reviewPin(event).fingerprint)
    assert.throws(() => reviewPin(event, { ...installed, version: plan.release.version }))
    assert.throws(() => reviewPin(event, { ...installed, branch: 'next' }))
  })
}

test('UPD-08 source and subtree changes fail before contacting another repository', async t => {
  const h = await exported(t)
  const installed = await h.install()
  const api = updateSource(h, installed)
  const { spec, upgrade } = api
  for (const change of [{ kind: 'controller' }, { expectedID: 'other.id' }, { commit: installed.commit },
    { subdirectory: undefined }, { subdirectory: 'Another' }, { repository: 'https://github.com/other/one' },
    { access: 'other' }, { identity: { ...spec.identity, owner: '88' } },
    { identity: { ...spec.identity, repository: '88' } }]) {
    await assert.rejects(inspectPackage({ ...spec, ...change }, api))
  }
  for (const change of [{ revision: { ...upgrade.revision, owner: '567' } },
    { listing: 'other' }, { installed: {} }, { installed: { ...installed, digest: 'invalid' } }]) {
    await assert.rejects(inspectPackage(spec, { ...api, upgrade: { ...upgrade, ...change } }))
  }
  assert.equal(api.requests.length, 0)
})

test('UPD-08 reject equal, lower, malformed, incompatible and cross-branch proposals', async t => {
  const h = await exported(t)
  const installed = await h.install()
  for (const options of [{ manifest: game('1+later') }, { manifest: game('0.9.9') },
    { manifest: game('2-beta.test!') }, { revision: { branch: 'next' } },
    { manifest: game('1.1', installed.id, '<minimumTeleOSVersion>9.9</minimumTeleOSVersion>') },
    { manifest: game('2', installed.id, '<updatePolicy>release</updatePolicy>') }]) {
    const api = updateSource(h, installed, options)
    await assert.rejects(inspectPackage(api.spec, api))
    assert.deepEqual(api.transfers, [])
  }
  const api = updateSource(h, installed)
  const plan = await inspectPackage(api.spec, api)
  const changed = { ...installed, catalog: 'b'.repeat(64) }
  const later = updateSource(h, changed)
  await assert.rejects(receivePackage(later.spec, plan, later))
  assert.equal(later.transfers.length, 0)
})

test('UPD-07 release to version still verifies a published tag and retains both policies at review', async t => {
  const tag = { name: 'v1.0', commit: pin }
  const h = await exported(t, false, { tag,
    manifest: game('1.0', 'example.one', '<updatePolicy>release</updatePolicy>') })
  const installed = await h.install()
  assert.equal(installed.tag, tag.name)
  const commit = '2'.repeat(40)
  for (const tag of [undefined, { name: 'v2.0', commit: pin }, { name: 'v2.0+other', commit }]) {
    const api = updateSource(h, installed, { tag })
    await assert.rejects(inspectPackage(api.spec, api))
  }
  const api = updateSource(h, installed, { tag: { name: 'v2.0', commit } })
  const { event } = await api.request()
  assert.equal(installed.policy, 'release')
  assert.equal(event.release.policy, 'version')
  assert.deepEqual(api.requests[0].approved, { ...tag, version: '1.0' })
  assert.throws(() => reviewPin(event))
  assert.throws(() => reviewPin({ ...event, release: { ...event.release, tag: undefined } }, installed))
  assert.equal(reviewPin(event, installed).version, '2.0')
  const record = exportReceipt(event, '1'.repeat(64), installed)
  assert.equal(record.tag, 'v2.0')
  assert.equal(record.policy, 'version')
})
