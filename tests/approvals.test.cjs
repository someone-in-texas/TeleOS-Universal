'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { reviewPin, IndividualApprovals, canConfirm } = require('../src/updates/approvals.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { neutral } = require('../src/input/gate.cjs')

const source = 'https://github.com/example/demo'
const baseline = { kind: 'controller', id: 'demo.pad', source, owner: '73', repository: '1', branch: 'stable',
  commit: 'b'.repeat(40), subdirectory: 'packages/Pad', version: '1.2', network: 'offline',
  digest: 'f'.repeat(64), payload: '2'.repeat(64), minimum: '2.0' }
const shop = { id: 'example.arcade', version: '1.0', policy: 'version',
  source: 'https://github.com/example/list', owner: '73', repository: '15', branch: 'main', commit: 'a'.repeat(40) }

function scenario({ release = {}, revision = {}, extra = '', item, edit = s => s } = {}) {
  const pkg = { ...baseline, ...release }
  const origin = { ...shop, ...revision }
  const tag = pkg.kind === 'game' ? 'cartridge' : 'controller'
  item ??= '<' + tag + ' id="' + pkg.id + '"><repository>' + source + '</repository>' +
    '<subdirectory>' + pkg.subdirectory + '</subdirectory><identity owner="73" repository="1"/>' +
    '<commit>' + pkg.commit + '</commit>' + extra + '</' + tag + '>'
  const bytes = Buffer.from(edit('<shop format="1"><id>example.arcade</id><name>Arcade</name>' +
    '<publisher>Example</publisher><version>1.0</version><description>Demo</description>' +
    '<collection name="Picks">' + item + '</collection></shop>'))
  origin.manifest = createHash('sha256').update(bytes).digest('hex')
  return { revision: origin, release: pkg, listing: pkg.kind + '/' + source + '/' + pkg.subdirectory,
    bytes, hostVersion: '2.1' }
}

test('SHOP-12 separate controller opt-in from approval, forget, offline revoke and removal', () => {
  const event = scenario()
  const { revision } = event
  const review = reviewPin(event)
  assert.ok(Object.isFrozen(review) && Object.isFrozen(review.pin) && review.xmlOnly)
  const permissions = new IndividualApprovals()
  assert.equal(permissions.enabled(revision), false)
  assert.throws(() => permissions.approve(review))
  permissions.enable(revision)
  assert.equal(permissions.allows(review), false)
  assert.throws(() => permissions.approve({ ...review }))
  permissions.approve(review)
  const stored = JSON.stringify(permissions.snapshot())
  assert.doesNotMatch(stored, /demo|https|Pad|main|stable|1\.2|packages/)
  const grants = new IndividualApprovals(JSON.parse(stored))
  assert.equal(grants.allows(reviewPin(scenario())), true)
  assert.equal(grants.allows({ ...review }), false)
  assert.equal(canConfirm(grants, review, event, false), true)
  for (const state of [undefined, null, 0, true, {}]) assert.equal(canConfirm(grants, review, event, state), false)
  for (const remove of ['revoke', 'forget', 'enable', 'disable']) {
    grants.approve(review)
    grants[remove](remove === 'revoke' ? review : revision)
    assert.equal(grants.enabled(revision), remove !== 'disable')
    assert.equal(grants.allows(review), false)
  }
})

test('SHOP-12 changing any accepted package, manifest, pin, review or source requires review again', () => {
  const grants = new IndividualApprovals()
  const original = reviewPin(scenario())
  grants.enable(shop)
  grants.approve(original)
  const changed = [
    scenario({ extra: '<note>Changed</note>' }),
    scenario({ edit: s => s.replace('Arcade', 'New Arcade') }),
    ...[{ kind: 'game' }, { id: 'demo.two' }, { version: '1.2+patch' }, { commit: 'c'.repeat(40) },
      { branch: 'next' }, { subdirectory: 'other/Pad' }, { minimum: '2.1' }, { policy: 'version' },
      { digest: '5'.repeat(64) }, { payload: '4'.repeat(64) }].map(release => scenario({ release })),
    ...[{ commit: 'e'.repeat(40) }, { owner: '10' }, { repository: '9' }, { branch: 'other' },
      { source: 'https://github.com/other/list' }].map(revision => scenario({ revision }))
  ]
  for (const item of changed) {
    const next = reviewPin(item)
    assert.notEqual(next.fingerprint, original.fingerprint)
    assert.equal(grants.allows(next), false)
    assert.equal(canConfirm(grants, original, item, false), false)
  }
  const newVersion = reviewPin(scenario({ release: { version: '1.3' } }))
  grants.approve(newVersion)
  assert.equal(grants.allows(original), false)
  assert.equal(grants.allows(newVersion), true)
  const game = scenario({ release: { kind: 'game' } })
  const old = reviewPin(game)
  grants.approve(old)
  assert.equal(old.xmlOnly, false)
  assert.equal(canConfirm(grants, old, scenario({ release: { kind: 'game', network: 'https' } }), false), false)
})

test('SHOP-12 reject inaccessible or unsupported versions, mismatches, unpinned and local items', () => {
  const base = scenario()
  for (const bad of [
    { ...base, hostVersion: '1.9' }, { ...base, listing: '' },
    { ...base, bytes: Buffer.concat([base.bytes, Buffer.from('\n')]) },
    scenario({ extra: '<access type="purchase" url="https://example.org/"/>' }),
    scenario({ item: '<controller id="demo.pad"><folder>Pad</folder></controller>' }),
    scenario({ edit: s => s.replace(/<commit>.*?<\/commit>/, '').replace(/<subdirectory>.*?<\/subdirectory>/, '') }),
    ...[{ id: 'other.shop' }, { policy: 'commit' }, { owner: '0' }, { version: '2' }, { tag: {} }]
      .map(revision => scenario({ revision })),
    ...[{ id: 'other.item' }, { kind: 'game' }, { source: 'https://github.com/else/demo' }, { version: 'alpha' },
      { repository: '8' }, { owner: '2' }, { network: 'https' }, { digest: '' }, { payload: undefined },
      { subdirectory: undefined }, { commit: 'c'.repeat(40) }, { policy: 'release' }]
      .map(change => ({ ...base, release: { ...baseline, ...change } }))
  ]) assert.throws(() => reviewPin(bad))
  assert.doesNotThrow(() => reviewPin(scenario({ release: {
    policy: 'release', tag: { name: 'v1.2', commit: baseline.commit }
  } })))
})

test('SHOP-12 malformed preferences fail closed', () => {
  const key = '2'.repeat(64)
  for (const entries of [null, {}, [[key, []], [key, []]], [['bad', []]], [[key, [['oops', key]]]],
    [[key, [[key, key], [key, key]]]], [[key, Array(129)]], Array(25)]) {
    assert.throws(() => new IndividualApprovals({ version: 1, entries }))
  }
  assert.throws(() => new IndividualApprovals({ version: 2, entries: [] }))
})

test('SHOP-13 recheck the stored permission and exact evidence after controller input', () => {
  for (const loss of ['none', 'permission', 'payload']) {
    const evidence = scenario()
    const original = reviewPin(evidence)
    const permissions = new IndividualApprovals()
    permissions.enable(evidence.revision)
    permissions.approve(original)
    let time = 0
    const hub = new ControllerHub({ action(_, index, token) {
      hub.beginConsent(index, token, () => canConfirm(new IndividualApprovals(permissions.snapshot()),
        original, evidence, false))
    } }, () => time)
    hub.context({ active: true, panel: 'listing', playing: false, count: 4 })
    hub.connect({ token: 1, key: 1 })
    const send = button => hub.event({ kind: 'state', token: 1,
      frame: { ...neutral, buttons: neutral.buttons.map((_, i) => Number(i === button)) } })
    send()
    send(0)
    const prompt = hub.consent
    prompt.presented()
    send()
    time = 220
    hub.tick()
    send(15)
    send()
    send(0)
    assert.equal(prompt.phase, 'checking')
    if (loss === 'permission') permissions.disable(evidence.revision)
    if (loss === 'payload') evidence.release.payload = '0'.repeat(64)
    assert.equal(prompt.consume(), loss === 'none')
  }
})

test('SHOP-12 an offline grant stays in one library and never follows a copy or an edited document', t => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { openStorage } = require('../src/console/storage.cjs')
  const { scratch } = require('../tools/scratch.cjs')
  const { GalleryPermissions } = require('../src/runtime/shop-permissions.cjs')
  const base = fs.mkdtempSync(path.join(scratch().temp, 'access-'))
  const file = path.join(base, 'console-v1', 'state.json')
  const event = scenario()
  const revision = event.revision, item = { entryID: event.listing, packageID: event.release.id }
  const review = reviewPin(event)
  let storage, access, current = revision
  function open(folder) {
    storage = openStorage(folder)
    access = new GalleryPermissions(storage, () => current)
  }
  t.after(() => {
    storage?.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  open(base)
  assert.deepEqual(access.status(revision, item), { enabled: false, saved: false })
  assert.throws(() => access.approve(revision, review))
  access.enable(revision)
  assert.equal(access.allows(revision, review, event, false), false)
  access.approve(revision, review)
  const serialized = fs.readFileSync(file, 'utf8')
  assert.doesNotMatch(serialized, /https|demo|Arcade|access-|main|packages|Pad|1\.2/)
  storage.close()
  open(base)
  const allowed = () => access.allows(revision, review, event, false)
  assert.deepEqual(access.status(revision, item), { enabled: true, saved: true })
  assert.ok(allowed())
  assert.ok(!access.allows(revision, review, event, true))
  assert.ok(!access.allows(revision, review, scenario({ release: { payload: '5'.repeat(64) } }), false))
  current = { ...revision, commit: '7'.repeat(40) }
  assert.ok(!allowed() && access.status(revision).blocked)
  assert.throws(() => access.approve(current, review))
  assert.deepEqual(access.status(current, item), { enabled: true, saved: false })
  current = revision
  access.revoke(revision, { ...item, packageID: 'demo.other' })
  assert.ok(allowed())
  access.revoke(revision, item)
  assert.ok(!allowed())
  access.approve(revision, review)
  access.disable(revision)
  access.enable(revision)
  assert.ok(!allowed())
  access.approve(revision, review)
  fs.appendFileSync(file, ' ')
  assert.ok(!allowed())
  assert.throws(() => access.enable(revision))
  storage.close()
  const copy = path.join(base, 'copy')
  fs.mkdirSync(copy)
  fs.cpSync(path.dirname(file), path.join(copy, 'console-v1'), { recursive: true })
  open(copy)
  assert.deepEqual(access.status(revision, item), { enabled: false, saved: false })
  assert.ok(!allowed())
  access.enable(revision)
  assert.ok(!allowed())
  storage.values.galleryPermissions.access = {}
  assert.ok(access.status(revision, item).blocked && !allowed())
  assert.throws(() => access.enable(revision))
})

test('UPD-08 omitted catalog constraints still require the installed source, branch, identity and package ID', () => {
  const { exportReceipt } = require('../src/updates/receipts.cjs')
  function evidence(commit, version) {
    const release = { commit, version, subdirectory: undefined, kind: 'game', id: 'demo.garden' }
    const item = '<cartridge><repository>' + source + '</repository><commit>' + commit + '</commit></cartridge>'
    return { ...scenario({ release, item }), listing: 'game/' + source }
  }
  const first = evidence('a'.repeat(40), '1')
  const receipt = exportReceipt(first, '7'.repeat(64))
  const next = evidence('d'.repeat(40), '2')
  assert.equal(reviewPin(next, receipt).id, receipt.id)
  for (const change of [{ owner: '5' }, { repository: '3' }, { branch: 'changed' },
    { source: source + '-new' }, { id: 'other.game' }, { subdirectory: 'extra' }]) {
    assert.throws(() => reviewPin({ ...next, release: { ...next.release, ...change } }, receipt))
  }
})

test('SHOP-04 never let an open listing or a saved preview revision stand in for an authored shop pin', () => {
  const { checkRoute } = require('../src/updates/approvals.cjs')
  const event = scenario()
  const { revision, listing, release } = event
  const { key, pin } = reviewPin(event)
  const route = { installed: { ...release, shopKey: pin.shopKey, listing: key }, revision, listing }
  const spec = { expectedID: release.id, kind: release.kind, repository: release.source,
    identity: { owner: release.owner, repository: release.repository }, subdirectory: release.subdirectory,
    commit: release.commit }
  checkRoute(spec, route)
  for (const change of [{ rolling: true }, { commit: undefined }, { commit: '0'.repeat(40) }]) {
    assert.throws(() => checkRoute({ ...spec, ...change }, route))
  }
})
