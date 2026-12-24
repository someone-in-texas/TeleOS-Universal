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

test('UPD-07 stored approval restricts checks to one public branch and rejects a moved candidate after reopening', async t => {
  const { exported } = require('./activate.cjs')
  const { SoftwareUpdates } = require('../src/updates/software.cjs')
  const { releaseInfo } = require('../src/updates/manifest.cjs')
  const initial = repository({ manifest: release, tag: { name: 'v1', commit } })
  const h = await exported(t)
  const { download, event } = await initial.request()
  const saved = await h.install({}, download, event)
  const calls = []
  let candidate = next
  const options = {
    version: '0.0.0', changed() {}, allowed: () => true,
    repository(request) {
      calls.push(request)
      const revision = { ...initial.revision, commit: candidate }
      return {
        select(url, requested) {
          assert.equal(url, saved.source)
          assert.equal(requested, saved.branch)
          return revision
        },
        list: () => [{ tagName: 'v2', draft: false, prerelease: false, publishedAt: '2026-01-01' }],
        reference(name) {
          assert.ok(['v1', 'v2'].includes(name))
          return { ref: 'refs/tags/' + name, object: { type: 'commit', sha: name === 'v1' ? commit : candidate } }
        },
        inspect: () => ({ ...revision, ...releaseInfo('game', game('2', saved.id, policy('release'))) })
      }
    }
  }
  function reopen() {
    h.reopen()
    const updates = new SoftwareUpdates(h.library, options)
    assert.equal(updates.items.length, 1)
    return updates
  }
  const before = reopen()
  assert.ok(await before.approve(before.review()))
  assert.equal(before.count, 1)
  assert.deepEqual(calls[0], { kind: 'game', source, approved: { name: 'v1', version: '1.0', commit } })
  const after = reopen()
  const [item] = after.items
  assert.equal(after.detail(item).pending.commit, next)
  candidate = '3'.repeat(40)
  assert.ok(await after.approve(after.review()))
  assert.equal(after.detail(item).pending, null)
  assert.ok(after.detail(item).issue)
  assert.equal(h.library.open(saved.id).metadata.id, saved.id)
})

test('UPD-01 a direct copy and a shop copy survive reopening and keep their own record formats', async t => {
  const { exported } = require('./activate.cjs')
  const { inventory } = require('../src/updates/inventory.cjs')
  const h = await exported(t)
  const shopReceipt = await h.install()
  const original = receiptKey(shopReceipt)
  assert.equal(h.storage.values.shopReceipts.format, 1)
  const api = repository({ controller: true })
  const { event, download } = await api.request()
  const direct = await h.install({}, download, event)
  h.reopen()
  const { book } = receiptBook(h.storage)
  assert.equal(h.storage.values.shopReceipts.format, 3)
  assert.equal(book.size, 2)
  assert.equal(receiptKey(book.get(shopReceipt.id)), original)
  const scan = inventory(h.library)
  assert.equal(scan.items.length, 1)
  assert.equal(scan.items[0].direct, receiptKey(direct))
  assert.equal(scan.issues.length, 1)
  const read = h.channels.read
  h.channels.read = dir => read(dir) === 'repository' ? 'pinned' : 'repository'
  assert.ok(!scan.current(scan.items[0]))
  assert.equal(inventory(h.library).items.length, 0)
})

function linked(release) {
  const { branch, owner, repository, commit, digest, tag, kind, id, source } = release
  return { kind, expectedID: id, repository: source, identity: { owner, repository }, rolling: true,
    commit, review: [branch, commit, digest, tag?.name ?? null] }
}

test('SHOP-04 require exact preview evidence before a recommendation can install from a direct repository', async () => {
  const { linkedRepository, reviewLinked } = require('../src/updates/repository.cjs')
  for (const options of [{}, { controller: true }, { tag: { name: 'v1.0', commit }, manifest: release }]) {
    const api = repository(options)
    const plan = await api.inspect()
    const event = api.event(plan)
    const spec = linked(plan.release)
    const details = { version: plan.release.version, manifest: plan.release.digest }
    assert.deepEqual(linkedRepository(spec, details), api.item)
    assert.deepEqual(reviewLinked(spec, event), reviewExport(event))
    assert.equal(reviewLinked(spec, event).channel, 'repository')
    assert.throws(() => reviewPin(event))
    const [branch, pin, digest, tag] = spec.review
    for (const change of [{ expectedID: 'example.other' }, { kind: 'system' }, { folder: 'Test' },
      { access: {} }, { subdirectory: 'Game' }, { repository: source + 's' }, { rolling: false }, { commit: next },
      { identity: { ...spec.identity, owner: '9' } }, { identity: { ...spec.identity, repository: '9' } },
      { review: [branch, pin, digest, tag ? null : 'v1.0'] }, { review: ['staging', pin, digest, tag] },
      { review: [branch, pin, content, tag] }, { commit: next, review: [branch, next, digest, tag] }]) {
      assert.throws(() => reviewLinked({ ...spec, ...change }, event))
    }
    assert.deepEqual(api.transfers, [])
  }
})

test('SHOP-11 only offer direct updates for the installed channel, branch, identities and eligible version', async () => {
  const { linkedRepository, reviewLinked } = require('../src/updates/repository.cjs')
  const installed = await receipt({ manifest: game('1.0', 'example.one', policy('commit')) })
  const api = repository({ installed, manifest: game('1.0', 'example.one', policy('commit')) })
  const plan = await api.inspect()
  const event = api.event(plan)
  const spec = linked(plan.release)
  const details = { version: plan.release.version, manifest: plan.release.digest }
  assert.deepEqual(linkedRepository(spec, details, installed), api.item)
  assert.deepEqual(reviewLinked(spec, event, installed), reviewExport(event, installed))
  assert.throws(() => linkedRepository(spec, { ...details, manifest: content }, installed))
  for (const change of [{ id: 'example.other' }, { kind: 'controller' }, { policy: 'version' }, { commit: next },
    { source: source + '-fork' }, { owner: '999' }, { branch: 'replaced' }, { repository: '1' },
    { channel: undefined }, { shopKey: content }, { subdirectory: 'Test' }]) {
    const different = { ...installed, ...change }
    assert.throws(() => linkedRepository(spec, details, different))
    assert.throws(() => reviewLinked(spec, event, different))
  }
  assert.deepEqual(api.transfers, [])
})

test('UPD-04 bind Internet access changes to the exact selected repository, including recovery', async () => {
  const featured = Buffer.from(game('1.1').toString().replace('type="web"', 'type="web" network="https"'))
  const installed = await receipt()
  const api = repository({ installed, manifest: featured })
  await assert.rejects(api.inspect(), /network/)
  api.settings.reviewNetwork = true
  const plan = await api.inspect()
  const event = api.event(plan)
  assert.equal(event.release.network, 'https')
  const result = exportReceipt(event, content, installed)
  assert.equal(result.network, 'https')
  assert.ok(follows(installed, result))
  assert.notEqual(receiptKey(result), receiptKey({ ...result, network: 'offline' }))
  assert.throws(() => receiptKey({ ...result, network: 'http' }))
  const changed = repository({ installed, manifest: game('1.1') })
  await assert.rejects(receiveRepository(api.item, plan, { ...changed.settings, reviewNetwork: true }))
  assert.deepEqual(changed.transfers, [])
  assert.deepEqual((await receiveRepository(api.item, plan, api.settings)).files.get(api.name), featured)
  const later = repository({ installed: result, manifest: game('1.2'), revision: { commit: '5'.repeat(40) } })
  const restored = exportReceipt(later.event(await later.inspect()), content, result)
  assert.equal(restored.network, 'offline')
  assert.ok(follows(result, restored))
})

test('UPD-01 private visibility binds the direct receipt, follow-up selection and recovery key', async () => {
  const { fromReceipt } = require('../src/updates/repository.cjs')
  for (const controller of [false, true]) {
    const options = { controller, authenticated: true, revision: { privateSource: true } }
    const initial = await receipt(options)
    const ordinary = await receipt({ controller })
    assert.ok(initial.privateSource)
    assert.equal(fromReceipt(initial).privateSource, true)
    assert.equal(fromReceipt(ordinary).privateSource, undefined)
    assert.notEqual(receiptKey(initial), receiptKey(ordinary))
    const storage = { checkCurrent() {}, write() {}, values: {} }
    const undo = reserveReceipt(storage, initial, controller ? undefined : {})
    assert.equal(storage.values.shopReceipts.format, 4)
    assert.equal(receiptKey(receiptBook(storage).book.get(initial.id)), receiptKey(initial))
    for (const value of [undefined, false, 1, 'private', null]) {
      assert.throws(() => receiptKey({ ...ordinary, privateSource: value }))
    }
    storage.values.shopReceipts.format = 3
    assert.throws(() => receiptBook(storage))
    undo()
    const upgrade = await receipt({ ...options, installed: initial })
    assert.ok(follows(initial, upgrade))
    assert.equal(follows(ordinary, upgrade), false)
    assert.equal(follows(initial, { ...ordinary, commit: next }), false)
    await assert.rejects(receipt({ ...options, installed: ordinary }))
    await assert.rejects(receipt({ installed: initial, authenticated: true }))
    const denied = repository({ installed: initial })
    await assert.rejects(denied.inspect())
    assert.equal(denied.requests.length, 0)
    reserveReceipt(storage, ordinary, controller ? undefined : {})
    assert.equal(storage.values.shopReceipts.format, 3)
    storage.values.shopReceipts.format = 4
    assert.throws(() => receiptBook(storage))
  }
})

test('UPD-10 private metadata needs an authenticated selection and cannot replace a public review', async () => {
  const revision = { privateSource: true }
  for (const options of [{ revision }, { revision, authenticated: 'true' },
    { revision, authenticated: true, head: { privateSource: undefined } },
    { revision: { privateSource: false }, authenticated: true }]) {
    const api = repository(options)
    await assert.rejects(api.inspect())
    assert.deepEqual(api.reads, [])
  }
  const signed = repository({ revision, authenticated: true })
  const other = repository({ authenticated: true })
  const privatePlan = await signed.inspect()
  const publicPlan = await other.inspect()
  assert.notEqual(reviewExport(signed.event(privatePlan)).fingerprint,
    reviewExport(other.event(publicPlan)).fingerprint)
  await assert.rejects(receiveRepository(signed.item, privatePlan, other.settings))
  await assert.rejects(receiveRepository(other.item, publicPlan, signed.settings))
  assert.deepEqual(signed.transfers, [])
  assert.deepEqual(other.transfers, [])
})

test('UPD-02 a locked private game stays playable while public checks continue after reopening', async t => {
  const { exported } = require('./activate.cjs')
  const { SoftwareUpdates } = require('../src/updates/software.cjs')
  const { GitHubAccess, signedReader } = require('../src/host/github-cli.cjs')
  const { releaseInfo } = require('../src/updates/manifest.cjs')
  const h = await exported(t)
  const personal = repository({ authenticated: true, revision: { privateSource: true } })
  const publicPad = repository({ controller: true })
  const first = await personal.request()
  const second = await publicPad.request()
  const saved = await h.install({}, first.download, first.event)
  h.reopen()
  await h.install({}, second.download, second.event)
  assert.equal(h.storage.values.shopReceipts.format, 4)
  const calls = []
  const day = 86400000
  let now = day, logins = 0
  const login = new GitHubAccess(() => { logins++; return Buffer.from('test-account') }, assert.fail)
  function start(provider) {
    h.reopen()
    const updates = new SoftwareUpdates(h.library, {
      login: provider, version: '0.0.0', changed() {}, allowed: () => true, now: () => now,
      repository(request, signal, send) {
        calls.push([request.kind, request.privateSource, signedReader(send, request.source)])
        const api = request.kind === 'game' ? personal : publicPad
        return { select: () => api.revision, inspect: () => ({ ...api.revision, ...releaseInfo(request.kind, api.bytes) }) }
      }
    })
    assert.equal(updates.items.length, 2)
    assert.equal(h.library.open(saved.id).metadata.id, saved.id)
    return updates
  }
  let checks = start()
  const game = checks.items.find(i => i.kind === 'game')
  assert.ok(game.privateSource && checks.detail(game).needsLogin)
  assert.ok(!checks.canCheck([game]))
  assert.equal(checks.review(false, game), undefined)
  const request = checks.review()
  assert.equal(request.omitted, 1)
  assert.deepEqual(request.items.map(i => i.kind), ['controller'])
  assert.ok(await checks.approve(request))
  assert.deepEqual(calls.splice(0), [['controller', undefined, false]])
  await login.enable(new AbortController().signal)
  checks = start(login)
  const all = checks.review(true)
  assert.equal(all.omitted, 0)
  assert.ok(await checks.approve(all))
  assert.deepEqual(calls.splice(0), [['game', true, true], ['controller', undefined, true]])
  assert.ok(checks.items.every(item => !checks.detail(item).issue))
  assert.equal(logins, 3)
  login.disable()
  now += day
  checks = start(login)
  assert.ok(await checks.daily())
  assert.deepEqual(calls.splice(0), [['controller', undefined, false]])
  assert.equal(logins, 3)
  assert.ok(checks.automatic)
  assert.doesNotMatch(JSON.stringify(h.storage.values), /test-account|Authorization/)
})
