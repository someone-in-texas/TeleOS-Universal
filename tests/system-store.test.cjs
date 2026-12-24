'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { installHome } = require('./system-fixture.cjs')
const { inspectDestination, selections, reserve } = require('../src/updates/system-store.cjs')
const { verifyImage } = require('../src/updates/system-image.cjs')

function example(t) {
  const fixture = installHome(t)
  const { root, library, trust, initial, input } = fixture
  const start = () => inspectDestination(root, library, true)
  const where = () => inspectDestination(root, library, false)
  const lookup = () => selections(where(), trust)
  const first = () => reserve(start(), trust, input())
  const change = pkg => reserve(where(), trust, input(pkg, 'update'), lookup())
  function prepare(slot, pkg) {
    pkg.extract(slot.application)
    return verifyImage(slot.staged().release, slot.application)
  }
  function select(slot = first(), pkg = initial) {
    const image = prepare(slot, pkg)
    const selected = slot.select(image.release.identity)
    assert.throws(() => slot.select(image.release.identity))
    slot.release()
    return selected
  }
  return { ...fixture, start, where, lookup, first, change, prepare, select }
}

test('BUILD-04 only a new, separate, unambiguous destination can be initialized', t => {
  const { base, root, library, start, first, where, trust, input } = example(t)
  for (const name of [base, library, path.join(library, 'Install'), path.join(base, '.hidden'),
    path.join(base, 'NUL'), path.join(base, 'nested', 'missing parent'), root + path.sep]) {
    assert.throws(() => inspectDestination(name, library, true))
  }
  assert.throws(() => reserve(start(), trust, { ...input(), signature: Buffer.alloc(64) }))
  assert.equal(fs.existsSync(root), false)
  const reviewed = start()
  fs.mkdirSync(root)
  assert.throws(start)
  assert.throws(where)
  assert.throws(() => reserve(reviewed, trust, input()))
  assert.deepEqual(fs.readdirSync(root), [])
  fs.writeFileSync(path.join(root, 'owner'), 'unknown')
  assert.throws(first)
  assert.throws(where)
  assert.equal(fs.readFileSync(path.join(root, 'owner'), 'utf8'), 'unknown')
})

test('UPD-12 only a selected copy participates in startup, including after interrupted writes', t => {
  const { first, start, where, lookup, make, select, change, prepare, root, library, trust, input } = example(t)
  const slot = first()
  assert.throws(start)
  assert.equal(lookup().current, undefined)
  assert.equal(lookup().pending, true)
  assert.throws(() => slot.select('unrelated'))
  const before = select(slot)
  const head = lookup()
  assert.deepEqual(head, { count: 1, current: before, previous: undefined, pending: false })
  const next = make(2)
  const interrupted = change(next)
  prepare(interrupted, next)
  assert.throws(() => reserve(where(), trust, input(next, 'update'), head))
  assert.equal(lookup().pending, true)
  assert.deepEqual(lookup().current, before)
  interrupted.release()
  assert.deepEqual(lookup(), head)
  assert.throws(() => interrupted.select(next.release.identity))
  assert.equal(fs.existsSync(interrupted.application), true)
  const current = select(change(next), next)
  assert.deepEqual(lookup(), { count: 2, current, previous: before, pending: false })
  verifyImage(before.release, before.folder)
  verifyImage(current.release, current.folder)
  assert.throws(() => change(next))
  assert.throws(() => reserve(where(), trust, input(make(3), 'update'), head))
  assert.equal(lookup().pending, false)
  for (const file of ['reference.json', 'release.json']) {
    const text = fs.readFileSync(path.join(current.folder, '..', file), 'utf8')
    assert.ok(!text.includes(library) && !text.includes(root))
  }
})

test('UPD-12 never adopt a different library, publisher, release, ownership lock or reference', t => {
  const { root, where, library, lookup, select, make, change } = example(t)
  const original = select()
  const { library: other, trust } = installHome(t)
  assert.throws(() => inspectDestination(root, other, false))
  assert.throws(() => selections(where(), trust))
  const slot = change(make(2))
  const lock = path.join(root, 'pending')
  fs.renameSync(lock, lock + '.former')
  fs.writeFileSync(lock, fs.readFileSync(lock + '.former'))
  assert.throws(slot.staged)
  assert.throws(slot.release)
  assert.equal(lookup().pending, true)
  assert.deepEqual(lookup().current, original)
  const file = path.join(original.folder, '..', 'reference.json')
  fs.appendFileSync(file, ' ')
  assert.throws(lookup)
  assert.equal(fs.existsSync(lock), true)
  assert.equal(fs.existsSync(path.join(library, 'state.json')), true)
})

test('UPD-12 unknown or incomplete history fails closed with all application files intact', t => {
  const { root, select, lookup, make, change } = example(t)
  const installed = select()
  const folder = path.join(root, 'selections')
  const marker = path.join(folder, fs.readdirSync(folder)[0])
  fs.mkdirSync(path.join(marker, 'extra'))
  assert.throws(lookup)
  fs.rmdirSync(path.join(marker, 'extra'))
  fs.mkdirSync(path.join(folder, '000003-' + installed.id))
  assert.throws(lookup)
  assert.throws(() => change(make(2)))
  verifyImage(installed.release, installed.folder)
  assert.equal(fs.readdirSync(folder).length, 2)
})

test('BUILD-04 replacement of an empty stage or selected library fails before selection', t => {
  const { first, lookup, library, initial } = example(t)
  const slot = first()
  fs.renameSync(slot.application, slot.application + '.original')
  fs.mkdirSync(slot.application)
  initial.extract(slot.application)
  assert.throws(() => slot.select(initial.release.identity))
  assert.equal(lookup().count, 0)
  fs.renameSync(library, library + '.original')
  fs.mkdirSync(library)
  fs.copyFileSync(path.join(library + '.original', 'owner'), path.join(library, 'owner'))
  assert.throws(lookup)
  slot.release()
})
