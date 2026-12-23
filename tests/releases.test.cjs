'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Releases, tagMatches, verifiedTag } = require('../src/updates/releases.cjs')

const id = n => n.toString(16).padStart(40, '0')
const tip = id(999)
const listing = (tagName, changes) => ({ tagName, draft: false, prerelease: false,
  publishedAt: '2026-01-01T00:00:00Z', ...changes })
const commit = n => ({ type: 'commit', sha: id(n) })
const annotation = n => ({ type: 'tag', sha: id(n) })
const reference = (name, object) => ({ ref: 'refs/tags/' + name, object })
const behind = sha => ({ status: 'behind', baseCommit: { sha: tip }, mergeBaseCommit: { sha }, aheadBy: 0, behindBy: 12 })

test('UPD-07 published tags match stable versions including the literal build suffix', () => {
  for (const tag of ['v1', 'v1.0', '1.0.0']) assert.equal(tagMatches(tag, '1.0.0'), true)
  assert.equal(tagMatches('v1.0+OS.01', '1+OS.01'), true)
  for (const version of ['2', '1', '1.0+os.01', '1+OS.1', '1-beta+OS.01']) {
    assert.equal(tagMatches('v1.0+OS.01', version), false)
  }
  for (const tag of ['v1-beta', 'V1', 'release/v1', '1.lock', '-1', 'refs/tags/v1', '1.00']) {
    assert.throws(() => tagMatches(tag, '1.0'))
  }
  const tag = { name: 'v1', commit: tip }
  verifiedTag(tag, tip, '1.0')
  assert.throws(() => verifiedTag(tag, id(1), '1.0'))
  assert.throws(() => verifiedTag(tag, tip, '1+build'))
})

test('UPD-07 consider the highest six eligible names across at most four pages of thirty', async () => {
  const calls = []
  const lookup = new Releases({ list(page, size) {
    calls.push([page, size])
    return Array.from({ length: size }, (_, i) => listing('v' + (page * size + i)))
  } })
  assert.deepEqual(await lookup.candidates(), ['v149', 'v148', 'v147', 'v146', 'v145', 'v144'])
  assert.deepEqual(calls, [1, 2, 3, 4].map(i => [i, 30]))
  const mixed = [listing('v1.1'), listing('v1.1'), listing('v4', { draft: true }), listing('v8', { prerelease: true }),
    listing('v7', { publishedAt: null }), listing('v3-rc.1'), listing('stable'), listing('2+abc'), listing('v2+xyz')]
  const filter = new Releases({ list: () => mixed })
  assert.deepEqual(await filter.candidates(), ['2+abc', 'v2+xyz', 'v1.1'])
  assert.deepEqual(await filter.candidates('2.0+xyz'), ['v2+xyz'])
  for (const batch of [Array(31).fill(listing('v1')), [null], [{ tagName: 'v1' }],
    [listing('v1', { publishedAt: 'yesterday' })], {}]) {
    await assert.rejects(new Releases({ list: () => batch }).candidates())
  }
})

test('UPD-07 references need the selected name, bounded unique annotations and a commit', async () => {
  const name = 'v1.2'
  const reader = { reference: n => reference(n, annotation(1)),
    annotation: sha => ({ tag: sha === id(1) ? name : 'older', sha,
      object: sha === id(4) ? commit(5) : annotation(parseInt(sha, 16) + 1) }) }
  const service = new Releases(reader)
  assert.deepEqual(await service.resolve(name), { name, commit: id(5) })
  for (const change of [
    { reference: () => reference('v2', commit(5)) },
    { reference: n => reference(n, { type: 'tree', sha: tip }) },
    { reference: n => reference(n, commit(0)) },
    { annotation: sha => ({ tag: name, sha, object: annotation(1) }) },
    { annotation: sha => ({ tag: name, sha, object: annotation(parseInt(sha, 16) + 1) }) },
    { annotation: sha => ({ tag: 'other', sha, object: commit(5) }) },
    { annotation: () => ({ tag: name, sha: id(8), object: commit(5) }) }
  ]) await assert.rejects(new Releases({ ...reader, ...change }).resolve(name))
  await assert.rejects(new Releases({ reference: assert.fail }).resolve('invalid tag'), /verify/)
})

test('UPD-07 recheck the previous tag first, skip unrelated tags and use only the selected history', async () => {
  const calls = []
  const lookup = new Releases({
    list: () => ['v1', 'v3', 'v4', 'v2'].map(n => listing(n)),
    reference(name) { calls.push(name); return reference(name, commit(Number(name.slice(1)))) },
    compare(base, sha) {
      assert.equal(base, tip)
      const status = sha === id(4) ? 'diverged' : sha === id(3) ? 'ahead' : 'behind'
      return { ...behind(sha), status }
    }
  })
  const approved = { name: 'v1', commit: id(1) }
  assert.deepEqual(await lookup.latest(tip, approved), { name: 'v2', commit: id(2) })
  assert.deepEqual(calls, ['v1', 'v4', 'v3', 'v2'])
  assert.deepEqual(await lookup.pinned(id(1), '1.0.0'), approved)
  await assert.rejects(lookup.pinned(id(2), '1.0'), /published tag/)
  calls.length = 0
  await assert.rejects(lookup.latest(tip, { name: 'v1', commit: id(2) }), /moved/)
  assert.deepEqual(calls, ['v1'])
  await assert.rejects(lookup.recheck({ name: 'v3', commit: id(4) }), /moved/)
})

test('UPD-07 incomplete history, canceled requests and unreachable tags cannot select a replacement', async () => {
  const reader = { list: () => [listing('2')], reference: n => reference(n, commit(2)) }
  for (const change of [{ status: 'identical' }, { baseCommit: { sha: id(9) } }, { mergeBaseCommit: { sha: id(5) } },
    { aheadBy: 1 }, { behindBy: 0 }, { status: 'behind', behindBy: '3' }, { status: 'diverged' }]) {
    await assert.rejects(new Releases({ ...reader, compare: () => ({ ...behind(id(2)), ...change }) }).latest(tip))
  }
  assert.equal(await new Releases({ compare: assert.fail }).contains(tip, tip), true)
  const controller = new AbortController()
  const lookup = new Releases({ ...reader, list() { controller.abort(); return reader.list() },
    reference: assert.fail }, controller.signal)
  await assert.rejects(lookup.latest(tip), { name: 'AbortError' })
})
