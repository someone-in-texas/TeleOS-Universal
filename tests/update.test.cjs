'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { checkUpdate, recheckUpdate, compatible } = require('../src/updates/check.cjs')

const hash = (n, size = 40) => n.toString(16).padStart(size, '0')
const digest = hash(6, 64)
const source = 'https://github.com/example/demo'
const origin = { source, owner: '51', repository: '21', branch: 'stable' }
const first = { ...origin, id: 'demo.one', kind: 'game', network: 'offline',
  version: '1.0', commit: hash(1), digest }
const second = { ...first, version: '2.0', commit: hash(2), digest: hash(7, 64) }
const third = { ...second, version: '3.0', commit: hash(3), digest: hash(8, 64) }
const pin = { shopKey: hash(9, 64), subdirectory: 'games/One', commit: first.commit }
const curated = { ...first, installedDigest: digest, pin, policy: 'commit', expectsPin: true }
const next = { ...pin, commit: second.commit }

function repository(overrides) {
  const calls = []
  const service = {
    select: () => ({ ...origin, commit: third.commit }),
    inspect(sha, kind, subdirectory) {
      const match = [first, second, third].find(item => item.commit === sha)
      return { ...match, kind, subdirectory }
    },
    compare: (tip, sha) => ({ baseCommit: { sha: tip }, mergeBaseCommit: { sha },
      aheadBy: 0, behindBy: 1, status: 'behind' }),
    list: () => ['v1', 'v2'].map(tagName => ({
      tagName, draft: false, prerelease: false, publishedAt: '2026-03-02T00:00:00Z'
    })),
    reference: name => ({ ref: 'refs/tags/' + name, object: { type: 'commit', sha: hash(Number(name.slice(1))) } }),
    ...overrides
  }
  const reader = Object.fromEntries(Object.entries(service).map(([name, fn]) =>
    [name, (...args) => { calls.push([name, ...args]); return fn(...args) }]))
  return Object.assign(reader, { calls })
}

test('UPD-04, UPD-08 verify both branch and inspected revision against the selected source', async () => {
  const reader = repository()
  const result = await checkUpdate(first, reader)
  assert.deepEqual(reader.calls, [['select', source, first.branch], ['inspect', third.commit, first.kind, undefined]])
  assert.equal(result.available, true)
  assert.equal(result.reminder, third.version)
  for (const change of [{ owner: '7' }, { repository: '8' }, { branch: 'main' }, { source: source + '-other' },
    { owner: '0' }, { repository: 21 }, { owner: '9223372036854775808' }]) {
    await assert.rejects(checkUpdate(first, repository({ select: () => ({ ...third, ...change }) })))
    await assert.rejects(checkUpdate(first, repository({ inspect: () => ({ ...third, ...change }) })))
  }
  for (const change of [{ id: 'demo.two' }, { kind: 'controller' }, { digest: 'none' }, { commit: second.commit },
    { subdirectory: 'other' }, { policy: 'future' }, { tag: { name: 'v3', commit: third.commit } }]) {
    await assert.rejects(checkUpdate(first, repository({ inspect: () => ({ ...third, ...change }) })))
  }
})

test('UPD-05 review the tip, display the last regular version and suppress a fully quiet chain', async () => {
  const installed = { ...first, kind: 'system' }
  const quiet = 'Changes\n\nTeleOS-Update: quiet'
  const page = regular => [3, 2].map(n => ({ sha: hash(n), parents: [{ sha: hash(n - 1) }],
    commit: { message: n === regular ? 'Visible' : quiet } }))
  for (const index of [1, 2, 3]) {
    const reader = repository({ history: () => page(index) })
    const result = await checkUpdate(installed, reader)
    assert.equal(result.release.commit, third.commit)
    assert.equal(result.available, true)
    assert.equal(result.reminder, [null, second.version, third.version][index - 1])
    assert.ok(!JSON.stringify(reader.calls).includes(first.commit))
  }
  const wrong = repository({ history: () => page(2), inspect: sha => ({ ...third, kind: 'system', commit: sha,
    owner: sha === second.commit ? '17' : third.owner }) })
  await assert.rejects(checkUpdate(installed, wrong))
  await assert.rejects(checkUpdate({ ...installed, commit: undefined }, repository()))
})

test('UPD-04 shared folders use natural version order, then digest when a label is absent', async () => {
  const local = { source, kind: first.kind, id: first.id, digest, network: 'offline' }
  for (const [installed, remote, manifest, expected] of [
    ['Field 9', 'Field 10', third.digest, true],
    ['Field 10', 'Field 9', third.digest, false],
    ['Field 10', 'Field 10', third.digest, false],
    ['Field 10', undefined, digest, false],
    [undefined, 'Field 10', third.digest, true],
    [undefined, undefined, digest, false],
    [undefined, undefined, third.digest, true]
  ]) {
    const reader = repository({ inspect: () => ({ ...third, version: remote, digest: manifest }) })
    const result = await checkUpdate({ ...local, version: installed }, reader)
    assert.equal(result.available, expected)
  }
})

test('UPD-06 observe a matching shared digest once, then report non-manifest changes without changing the baseline', async () => {
  const shared = { source, kind: first.kind, id: first.id, digest, policy: 'commit', network: 'offline' }
  const reader = repository({ select: () => first })
  const initial = await checkUpdate(shared, reader)
  assert.equal(initial.available, false)
  assert.equal(initial.observation.commit, first.commit)
  const options = { observed: initial.observation }
  const later = await checkUpdate(shared, repository({ inspect: () => ({ ...third, digest }) }), options)
  assert.equal(later.available, true)
  assert.equal(later.reminder, third.commit)
  assert.deepEqual(later.observation, initial.observation)
  const different = await checkUpdate(shared, repository())
  assert.equal(different.available, true)
  assert.equal(different.observation, undefined)
  const changed = repository({ select: () => ({ ...third, owner: '844' }) })
  await assert.rejects(checkUpdate(shared, changed, options))
  const edited = await checkUpdate({ ...shared, digest: second.digest }, repository(), options)
  assert.equal(edited.observation, undefined)
})

test('UPD-08 block direct takeover, lost receipts, changed subtrees and unrelated history before review', async () => {
  for (const [item, offer] of [[first, next], [curated], [{ ...curated, pin: undefined }], [curated, pin],
    [{ ...curated, installedDigest: third.digest }, next], [curated, { ...next, subdirectory: 'other' }],
    [curated, { ...next, shopKey: hash(12, 64) }], [curated, { ...next, subdirectory: '../game' }]]) {
    const service = repository()
    await assert.rejects(checkUpdate(item, service, { pin: offer }))
    assert.equal(service.calls.length, 0)
  }
  const compare = repository().compare
  for (const failure of [third.commit, next.commit]) {
    const reader = repository({ compare: (base, sha) =>
      ({ ...compare(base, sha), status: base === failure ? 'diverged' : 'behind' }) })
    await assert.rejects(checkUpdate(curated, reader, { pin: next }), /history/)
  }
  const reader = repository()
  const result = await checkUpdate(curated, reader, { pin: next })
  assert.deepEqual(reader.calls.slice(1), [['compare', third.commit, second.commit],
    ['compare', second.commit, first.commit], ['inspect', second.commit, 'game', next.subdirectory]])
  assert.equal(result.release.commit, next.commit)
  assert.equal(result.reminder, '2.0.0')
  assert.equal(result.policyChange, true)
  const same = repository({ inspect: () => ({ ...second, version: first.version, subdirectory: next.subdirectory }) })
  await assert.rejects(checkUpdate(curated, same, { pin: next }), /higher numeric/)
})

test('UPD-07 releases require exact tag evidence through policy transitions and at subsequent checks', async () => {
  const approval = { ...first, policy: 'release', tag: { name: 'v1', commit: first.commit } }
  const result = await checkUpdate(approval, repository())
  assert.deepEqual(result.release.tag, { name: 'v2', commit: second.commit })
  assert.equal(result.policyChange, true)
  const service = repository({ reference: name => ({ ref: 'refs/tags/' + name,
    object: { type: 'commit', sha: name === 'v2' ? third.commit : first.commit } }),
    inspect: () => ({ ...third, version: second.version }) })
  await assert.rejects(checkUpdate(approval, service, { observed: result.observation }), /moved/)
  await assert.rejects(recheckUpdate(approval, result, service), /changed/)
  const pinned = { ...curated, policy: approval.policy, tag: approval.tag }
  const check = await checkUpdate(pinned, repository(), { pin: next })
  assert.equal(check.release.tag.commit, next.commit)
  await assert.rejects(checkUpdate(pinned, repository({ list: () => [] }), { pin: next }), /published tag/)
})

test('UPD-04, UPD-09 controller edits fail closed and incompatible upgrades remain visible', async () => {
  const mapping = { ...first, kind: 'controller', installedDigest: digest, xmlOnly: true }
  await assert.rejects(checkUpdate({ ...mapping, digest: third.digest }, repository()), /local edits/)
  assert.ok((await checkUpdate(mapping, repository())).available)
  const reader = repository({ inspect: () => ({ ...third, minimum: '2.2', network: 'https' }) })
  const preview = await checkUpdate(first, reader, { hostVersion: '2.1' })
  assert.ok(preview.available && preview.networkChange)
  assert.equal(preview.requires, '2.2')
  await assert.rejects(recheckUpdate(first, preview, reader, { hostVersion: '2.3' }))
  assert.equal(compatible('unknown', '1'), false)
  assert.equal(compatible('2.2-beta', '2.2'), false)
  assert.equal(compatible('2.2.0+2', '2.2'), true)
  const actual = await checkUpdate(first, reader, { hostVersion: '2.3' })
  assert.equal(actual.requires, undefined)
  await assert.rejects(recheckUpdate(first, actual, reader, { hostVersion: '2.1' }), /changed/)
  await assert.rejects(recheckUpdate({ ...first, digest: third.digest }, actual, reader), /installation changed/)
  await assert.rejects(recheckUpdate(first, actual, repository(), { hostVersion: '2.3' }), /changed/)
  assert.deepEqual(await recheckUpdate(first, actual, reader, { hostVersion: '2.3' }), actual)
})
