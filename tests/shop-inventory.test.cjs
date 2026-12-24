'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { inventory } = require('../src/updates/inventory.cjs')
const { exported } = require('./activate.cjs')
const { game } = require('./public-gallery.cjs')

for (const controller of [true, false]) {
  const kind = controller ? 'controller' : 'game'
  test('UPD-04 bind the ' + kind + ' to the original shop instead of suggestions in XML', async t => {
    const h = await exported(t, controller)
    const saved = await h.install()
    h.reopen()
    const { revision, listing } = h.event
    const original = { revision, listing, spec: h.api.spec }
    let route = original
    const lookup = id => id === saved.id && route
    const scan = () => inventory(h.library, lookup)
    const found = scan()
    assert.deepEqual(found.issues, [])
    const [item] = found.items
    assert.equal(found.items.length, 1)
    assert.equal(item.upstream, 'https://github.com/example/other')
    assert.equal(item.source, saved.source)
    assert.equal(item.branch, saved.branch)
    assert.equal(item.pin.offered, saved.commit)
    assert.equal(item.pin.source, revision.source)
    assert.ok(Object.isFrozen(item.pin))
    assert.ok(!JSON.stringify(found).includes(h.base))
    assert.equal(found.route(item), original.spec)
    assert.throws(() => found.route({ ...item }))
    for (route of [null, { ...original, listing: 'other' },
      { ...original, revision: { ...revision, owner: '955' } },
      { ...original, revision: { ...revision, branch: 'other' } },
      ...[{ kind: 'system' }, { expectedID: 'another.item' }, { repository: item.upstream },
        { identity: { ...original.spec.identity, repository: '96' } }, { subdirectory: 'Other' },
        { access: {} }].map(fields => ({ ...original, spec: { ...original.spec, ...fields } }))]) {
      assert.equal(found.current(item), false)
      assert.throws(() => found.route(item))
      assert.deepEqual(scan().items, [])
    }
    route = { ...original, spec: { ...original.spec, commit: '8'.repeat(40) } }
    const updated = scan().items[0]
    assert.equal(updated.key, item.key)
    assert.notEqual(updated.binding, item.binding)
    route = { ...original, revision: { ...revision, commit: '4'.repeat(40) } }
    assert.notEqual(scan().items[0].binding, item.binding)
    assert.equal(found.current(item), false)
    route = original
    assert.equal(found.current(item), true)
    const read = h.channels.read
    h.channels.read = () => 'direct'
    assert.deepEqual(scan().items, [])
    assert.equal(found.current(item), false)
    h.channels.read = read
    fs.appendFileSync(h.file, ' ')
    assert.deepEqual(scan().items, [])
    assert.equal(found.current(item), false)
  })
}

test('UPD-08 package XML without any repository can still follow its receipt', async t => {
  const h = await exported(t, false, { manifest: game() })
  const installed = await h.install()
  h.reopen()
  const found = inventory(h.library, () => ({ ...h.event, spec: h.api.spec }))
  assert.deepEqual(found.issues, [])
  assert.equal(found.items[0].source, installed.source)
  assert.equal(found.items[0].upstream, undefined)
  assert.ok(found.current(found.items[0]))
})

test('UPD-08 re-adding a public source can find the receipt without inheriting its automated check', async t => {
  const h = await exported(t)
  const saved = await h.install()
  h.reopen()
  let instance = 'a'.repeat(64)
  const { revision, listing } = h.event
  const scan = () => inventory(h.library, (id, key) => {
    assert.equal(id, saved.id)
    assert.equal(key, saved.shopKey)
    if (instance) return { revision, listing, spec: h.api.spec, instance }
  })
  const first = scan(), [item] = first.items
  assert.equal(first.current(item), true)
  instance = undefined
  assert.equal(first.current(item), false)
  assert.equal(scan().items.length, 0)
  instance = 'b'.repeat(64)
  assert.equal(first.current(item), false)
  const [fresh] = scan().items
  assert.equal(item.key, fresh.key)
  assert.notEqual(item.binding, fresh.binding)
  assert.equal(fresh.pin.source, item.pin.source)
})
