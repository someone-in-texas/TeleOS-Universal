'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { catalog } = require('../src/packages/catalog.cjs')
const { reconcileShop, checkedSources, encodeHistory, readRecords } = require('../src/updates/shop-history.cjs')
const { filename, readMoves, preserves, fetchMoves } = require('../src/packages/source-moves.cjs')
const { sourceChange, accepting } = require('../src/updates/source-history.cjs')
const { independent: sample } = require('../vendor/contract/fixtures/source-moves.json')
const moves = sample.xml
const both = moves.replace('</sourceMoves>', sample.second + '</sourceMoves>')
const first = { url: 'https://github.com/studio/old', owner: '11', repository: '31', subdirectory: 'Games/Stars' }
const last = { url: 'https://github.com/second/studio', owner: '12', repository: '33', subdirectory: 'Star Game' }
const pin = '1'.repeat(40)
const id = sample.listing.id
const read = (xml, entries) => readMoves(Buffer.from(xml), sample.shop, entries)
function shop(point, xml, sha = pin) {
  const entries = point ? `<collection name="Arcade"><cartridge id="${id}"><repository>${point.url}</repository>` +
    `<identity owner="${point.owner}" repository="${point.repository}"/>` +
    (point.subdirectory ? `<subdirectory>${point.subdirectory}</subdirectory>` : '') +
    `<commit>${sha}</commit></cartridge></collection>` : ''
  const value = catalog(Buffer.from(`<shop format="1"><id>${sample.shop}</id><name>Stars</name>` +
    `<publisher>Studio</publisher><description>Games</description><version>1</version>${entries}</shop>`))
  if (xml) value.moves = read(xml, value.entries)
  return value
}
const old = shop(first), moved = shop(sample.listing, moves, sample.listing.commit), final = shop(last, both)
function next(candidate, record) { return reconcileShop(candidate, record?.history, false, record?.sources) }
function decision(candidate, record, key) {
  return sourceChange(candidate.moves, record.sources, candidate.entries[0], key)
}

test('SHOP-04 shared contract, numeric precision, exact root and refusal vectors', () => {
  const one = read(moves)
  const message = moves.replace('Stars moved', 'The label xmlns=Stars moved')
  assert.ok(preserves(one, read('\ufeff' + message.replace('<move ', '\n\t<move '))))
  for (const mark of '\u00a0\u0085\u200b\ufeff') {
    assert.throws(() => read(moves.replace('<from ', mark + '<from ')))
  }
  assert.equal(one.paths.get(id)[0].from.subdirectory, 'Games/Stars')
  assert.equal(one.paths.get(id)[0].to.subdirectory, undefined)
  assert.ok(preserves(one, read(both)))
  assert.ok(!preserves(read(both), one))
  assert.ok(!preserves(one, undefined))
  assert.equal(read(moves.replaceAll('owner="11"', 'owner="9223372036854775807"'))
    .paths.get(id)[0].from.owner, '9223372036854775807')
  for (const [name, pattern, replacement] of sample.invalid) {
    assert.ok(moves.includes(pattern))
    assert.throws(() => read(moves.replace(pattern, replacement)), /publisher/, name)
  }
  assert.throws(() => read(' '.repeat(65536) + moves))
  assert.throws(() => read(moves, old.entries))
  assert.throws(() => read(moves, [{ ...moved.entries[0], commit: '0'.repeat(40) }]))
  for (const field of ['identity', 'commit', 'expectedID']) {
    assert.throws(() => read(moves, [{ ...moved.entries[0], [field]: undefined }]))
  }
})

test('SHOP-04 tree absence, aliases, symlinks and failed downloads remain distinct', async () => {
  function files(paths, fail) {
    return {
      index: () => ({ entries: () => paths.map(path => ({ path })), file() { if (fail) throw new Error('link') } }),
      file: () => Buffer.from(moves)
    }
  }
  const map = new Map()
  await fetchMoves(files([]), map)
  assert.equal(map.size, 0)
  for (const bad of [files([filename.toLowerCase()]), files([filename, filename]), files([filename], true),
    { ...files([filename]), file: async () => { throw new Error('offline') } }, {}]) {
    await assert.rejects(fetchMoves(bad, map))
    assert.equal(map.size, 0)
  }
  await fetchMoves(files([filename]), map)
  assert.equal(map.get(filename).toString(), moves)
})

test('SHOP-04 declared moves preserve evidence across skipped releases, withdrawals and restarts', () => {
  const initial = next(old)
  const pending = next(moved, initial)
  const a = decision(moved, pending)
  assert.equal(a.previous[3], pin)
  assert.ok(a.sameOwner)
  assert.equal(pending.changed.length, 0)
  assert.deepEqual(next(moved, pending), pending)
  assert.equal(decision(moved, next(moved)), undefined)
  assert.equal(decision(moved, pending, a.from.key), undefined)
  const direct = next(final, initial)
  const skipped = next(final, next(shop(undefined, moves), pending))
  for (const state of [direct, skipped]) {
    const b = decision(final, state)
    assert.equal(b.steps.length, 2)
    assert.equal(b.sameOwner, false)
    assert.equal(b.from.key, a.from.key)
    const accepted = { ...state, sources: accepting(state.sources, b) }
    assert.equal(decision(final, next(final, accepted)), undefined)
    assert.equal(decision(final, accepted, b.from.key).steps.length, 2)
    assert.equal(decision(final, accepted, a.to.key), undefined)
    assert.throws(() => next(moved, accepted))
    assert.throws(() => next(old, accepted))
  }
  const agreed = { ...pending, sources: accepting(pending.sources, a) }
  const second = next(final, agreed)
  assert.equal(decision(final, second).from.key, a.to.key)
  assert.equal(decision(final, second).steps.length, 1)
  assert.equal(second.sources.retired.length, 2)
})

test('SHOP-04 a pending destination cannot gain contact permission or shed observed pins', () => {
  const pending = next(moved, next(old))
  const revised = shop(sample.listing, moves, '2'.repeat(40))
  const changed = next(revised, pending)
  assert.equal(changed.changed.length, 0)
  const change = decision(revised, changed)
  assert.deepEqual(change.observed, [[change.to.key, sample.listing.commit]])
  assert.throws(() => next(moved, changed))
  const approved = { ...changed, sources: accepting(changed.sources, change) }
  assert.deepEqual(approved.sources.observed, [])
  assert.equal(next(shop(sample.listing, moves, '3'.repeat(40)), approved).changed.length, 1)
})

test('SHOP-04 mismatched or insufficient evidence, history edits and retargeting stay blocked', () => {
  const state = next(old), pending = next(moved, state)
  assert.throws(() => next(shop(sample.listing), state))
  assert.throws(() => next(shop({ ...first, repository: '34' }), state))
  for (const [field, value] of [[0, 'a'.repeat(64)], [1, 'controller'], [2, 'studio.other'],
    [3, null], [5, '12'], [6, '999'], [7, ['main', 'b'.repeat(40), 'c'.repeat(64), null]]]) {
    const copy = structuredClone(state)
    copy.history[0][field] = value
    assert.throws(() => next(moved, copy))
  }
  const revision = { id: sample.shop, moves: moved.moves.digest, commit: 'f'.repeat(40),
    contents: '8'.repeat(64), source: 'https://github.com/studio/shop', owner: '11', repository: '34', branch: 'main' }
  const { history, sources } = pending
  const file = encodeHistory(revision, history, sources)
  assert.deepEqual(readRecords(revision, file.bytes, file.digest), { history, sources })
  assert.throws(() => readRecords({ ...revision, commit: pin }, file.bytes, file.digest))
  for (const edit of [s => s.retired.pop(), s => s.skipped.push(s.retired[0]), s => s.accepted.push(s.accepted[0]),
    s => s.document = read(both).document, s => s.accepted[0][1] = '2'.repeat(64)]) {
    const copy = structuredClone(sources)
    edit(copy)
    assert.throws(() => checkedSources(revision, history, copy))
  }
})

test('SHOP-04 the offline Gallery shortcut checks the actual included catalog and companion', () => {
  const { validate } = require('../tools/validate.cjs')
  const { seed } = require('../src/packages/gallery.cjs')
  const result = validate('--validate-shop', ['--gallery'])
  assert.ok(result[0].includes('v' + seed.version))
  assert.ok(result.includes('Source Moves 1 · declarations checked'))
  assert.equal(result.filter(line => line.startsWith('Unchecked game')).length, 5)
})
