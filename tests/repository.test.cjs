'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { inspectPackage, inspectRepository, receivePackage, receiveRepository, claimExport } =
  require('../src/updates/public-package.cjs')
const { exportReceipt, reviewExport, receiptKey, receiptBook, reserveReceipt, follows } =
  require('../src/updates/receipts.cjs')
const { reviewPin } = require('../src/updates/approvals.cjs')
const { source: shop } = require('./public-package.cjs')
const { game } = require('./public-gallery.cjs')
const { repository, source, commit, next } = require('./repository.cjs')
const content = '9'.repeat(64)
const policy = name => '<updatePolicy>' + name + '</updatePolicy>'
const release = game('1.0', 'example.one', policy('release'))

async function receipt(options = {}) {
  const { event } = await repository(options).request()
  return exportReceipt(event, event.kind === 'controller' ? event.release.digest : content, options.installed)
}

for (const controller of [false, true]) {
  test('UPD-04 bind a root ' + (controller ? 'mapping' : 'game') + ' to the selected source and exact Git tree', async () => {
    const api = repository({ controller })
    const { item, name, settings, event, transfers, reads, requests } = api
    const plan = await api.inspect()
    assert.equal(plan.count, controller ? 1 : 3)
    assert.equal(plan.release.source, source)
    assert.equal(plan.release.upstream, 'https://github.com/example/elsewhere')
    assert.equal(plan.release.channel, 'repository')
    assert.equal(plan.replacing, undefined)
    assert.deepEqual(transfers, [])
    assert.deepEqual(reads, [name])
    const evidence = event(plan)
    const review = reviewExport(evidence)
    assert.equal(review.xmlOnly, controller)
    assert.equal(review.pin, undefined)
    assert.throws(() => reviewPin(evidence))
    for (const change of [{ source: source + '-fork' }, { kind: 'shop' }, { revision: {} }, { bytes: api.bytes }]) {
      assert.throws(() => reviewExport({ ...evidence, ...change }))
    }
    for (const changed of [{ ...item, access: {} }, { ...item, source: 'git@github.com:example/one' },
      { ...item, source: source + '?token=value' }, { ...item, kind: 'shop' }]) {
      await assert.rejects(inspectRepository(changed, settings))
    }
    const other = shop({ controller })
    await assert.rejects(receivePackage(other.spec, plan, other))
    await assert.rejects(receiveRepository(item, await inspectPackage(other.spec, other), settings))
    await assert.rejects(receiveRepository(item, structuredClone(plan), settings))
    assert.equal(requests.length, 1)
    const result = await receiveRepository(item, plan, settings)
    assert.equal(requests.length, 2)
    assert.deepEqual(reads, [name, name])
    assert.deepEqual(transfers, controller ? [] : ['NOTICE', 'index.html'])
    assert.deepEqual([...result.files.keys()], [name, ...transfers])
    assert.equal(claimExport(result), result)
    assert.throws(() => claimExport(result))
  })
}

test('UPD-04 close the source on declaration, branch, owner, contents or consent changes', async () => {
  const api = repository()
  const plan = await api.inspect()
  for (const options of [{ revision: { source: source + 'x' } }, { revision: { branch: 'other' } },
    { head: { commit: next } }, { revision: { owner: '124' } }, { revision: { repository: '457' } },
    { revision: { commit: next } }, { discovered: game('1.0', 'example.other') }, { manifest: game('1.1') },
    { manifest: game('1', 'example.one', '<minimumTeleOSVersion>2.1</minimumTeleOSVersion>') },
    { manifest: Buffer.from(game().toString().replace('type="web"', 'type="web" network="https"')) }]) {
    const changed = repository(options)
    await assert.rejects(receiveRepository(api.item, plan, changed.settings))
    assert.deepEqual(changed.transfers, [])
  }
  await assert.rejects(receiveRepository(api.item, plan, { ...api.settings, active: () => false }))
  api.files.set('index.html', Buffer.from('edit'))
  await assert.rejects(receiveRepository(api.item, plan, api.settings))
  assert.deepEqual(api.transfers, [])
  for (const options of [{ transfer: files => files.set('NOTICE', Buffer.from('changed')) },
    { transfer: (_, stop) => stop.abort() }, { recheck: () => { throw new Error('Source moved') } }]) {
    await assert.rejects(receiveRepository(api.item, plan, repository(options).settings))
  }
})

test('UPD-07 initial release and tag must agree with the head identity, policy and build suffix', async () => {
  const tag = { name: 'v1', commit }
  const options = { manifest: release, tag, head: { commit: next } }
  const saved = await receipt(options)
  assert.equal(saved.tag, 'v1')
  assert.equal(saved.selection, 'release')
  for (const bad of [{ tag: undefined }, { tag: { name: 'v1+other', commit } }, { tag: { name: 'v1', commit: next } },
    { discovered: game('1', 'example.other', policy('release')) }, { discovered: game() },
    { manifest: game('1'), discovered: release }, { tag: { name: '1.0-rc', commit } }]) {
    await assert.rejects(repository({ ...options, ...bad }).inspect())
  }
})

test('UPD-06 keep installed policy while reviewing commit, version and release transitions', async () => {
  const first = await receipt()
  const second = await receipt({ installed: first, manifest: release })
  assert.equal(second.selection, null)
  assert.equal(second.policy, 'release')
  assert.equal(second.tag, null)
  assert.ok(follows(first, second))
  const third = { installed: second, revision: { commit: '4'.repeat(40) },
    manifest: game('2.3', 'example.one', policy('version')) }
  await assert.rejects(receipt(third))
  const selected = await receipt({ ...third, tag: { name: 'v2.3', commit: third.revision.commit } })
  assert.equal(selected.policy, 'version')
  assert.equal(selected.selection, 'release')
  assert.ok(follows(second, selected))
  for (const options of [{ manifest: game('2.3') }, { manifest: game('1') }, { manifest: game('label') },
    { manifest: game('3', 'example.other') }, { manifest: game('3'), revision: { owner: '234' } },
    { manifest: game('3'), revision: { branch: 'fork' } }, { manifest: game('3'), revision: { repository: '789' } }]) {
    await assert.rejects(receipt({ ...options, installed: selected }))
  }
  const last = await receipt({ installed: selected, manifest: game('3') })
  assert.ok(follows(selected, last))
  assert.equal(last.tag, null)
  assert.equal(last.policy, null)
  assert.equal(last.selection, 'version')
})

test('UPD-01 preserve absent or legacy versions without weakening receipt validation', async () => {
  const unversioned = Buffer.from(game('1').toString().replace('<version>1</version>', ''))
  for (const manifest of [unversioned, game('build 8')]) {
    const old = await receipt({ manifest })
    assert.equal(old.version, manifest === unversioned ? null : 'build 8')
    const changed = await receipt({ manifest, installed: old })
    assert.ok(follows(old, changed))
    const storage = { checkCurrent() {}, write() {}, values: {} }
    const undo = reserveReceipt(storage, old, {})
    assert.equal(storage.values.shopReceipts.format, 3)
    assert.equal(receiptKey(receiptBook(storage).book.get(old.id)), receiptKey(old))
    for (const change of [{ selection: 'release' }, { tag: 'v1' }, { channel: 'pinned' },
      { version: '\n' }, { catalog: content }, { source: 'elsewhere' }, { shopKey: content }, { branch: 'HEAD' }]) {
      assert.throws(() => receiptKey({ ...old, ...change }))
    }
    storage.values.shopReceipts.format = 2
    assert.throws(() => receiptBook(storage))
    undo()
    assert.equal(receiptBook(storage).book.size, 0)
  }
})
