'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { CatalogChecks } = require('../src/console/catalog-checks.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { CatalogSchedule, sourceReview } = require('../src/updates/catalog-schedule.cjs')
const { catalog } = require('../src/packages/catalog.cjs')
const { seed } = require('../src/packages/gallery.cjs')
const { xml } = require('./public-gallery.cjs')
const entry = catalog(xml()).entries[0]
const { kind, expectedID, repository, commit, identity, subdirectory } = entry
const item = { kind, id: expectedID, packageID: expectedID, repository, commit, identity, subdirectory, label: 'One' }
const shop = { id: seed.id, name: 'Example', items: { [item.id]: item }, policy: 'version' }
const review = sourceReview(shop)
const day = 86400000

test('SHOP-16 daily consent covers exact package identities and paths independently of pins or labels', () => {
  assert.equal(review.sources[0].source, seed.source)
  assert.ok(review.sources[1].source.includes(item.subdirectory))
  assert.ok(review.permit(entry))
  assert.ok(review.permit({ ...item, label: 'Two', commit: '2'.repeat(40) }))
  for (const change of [{ kind: 'controller' }, { subdirectory: 'one' }, { repository: repository + 's' },
    { identity: { ...identity, owner: '456' } }, { identity: { ...identity, repository: '1' } },
    { packageID: 'example.two' }]) {
    const altered = { ...item, ...change }
    assert.equal(review.permit(altered), false)
    assert.notEqual(sourceReview({ ...shop, items: { altered } }).scope, review.scope)
  }
  assert.ok(Object.isFrozen(review.sources[1]))
})

test('SHOP-16 schedule defaults off, persists no URLs and honors the later check or attempt', () => {
  const storage = { values: {}, write() {} }
  const first = new CatalogSchedule(storage)
  assert.equal(first.delay(review, 0, day * 3), undefined)
  first.save(review, day)
  assert.doesNotMatch(JSON.stringify(storage.values), /github|one|shop/i)
  const schedule = new CatalogSchedule(storage)
  assert.equal(schedule.delay(review, 0, 0), day)
  assert.equal(schedule.delay(review, day + 100, day * 2), 100)
  assert.equal(schedule.delay(review, 0, day * 2), 0)
  assert.equal(schedule.delay(review, NaN, day * 2), undefined)
  assert.equal(schedule.delay({ scope: 'changed' }, 0, day * 3), undefined)
  const before = structuredClone(storage.values)
  storage.write = () => { throw new Error('Full') }
  assert.throws(() => schedule.save(null, day), /Full/)
  assert.deepEqual(storage.values, before)
  storage.values.galleryChecks.attempt++
  assert.throws(() => schedule.save(review, day), /settings/)
  for (const raw of [null, 1, {}, { ...before.galleryChecks, extra: 1 }, { ...before.galleryChecks, attempt: -1 }]) {
    const broken = new CatalogSchedule({ values: { galleryChecks: raw }, write: assert.fail })
    assert.ok(broken.damaged && !broken.enabled)
    assert.throws(() => broken.save(null, day), /settings/)
  }
})

function setup(t) {
  const storage = { values: {}, write() {} }
  const menu = new ConsoleMenu({ game: { id: 'example.test' }, media: new Map() }, storage, 'linux-x64')
  menu.software = { busy: false }
  const calls = []
  const store = { shop, checked: 0, async refresh(options) { calls.push(options); return false } }
  let now = 2 * day
  const host = { menu, storage, updates: { allowed: () => !host.blurred },
    profiles: { available: () => !menu.desktopBlocked }, present() { checks.sync() } }
  const checks = menu.catalogChecks = new CatalogChecks(host, store, assert.fail, () => now)
  t.after(() => checks.close())
  function send(key, pad = false) {
    const effect = menu.action(key, pad)
    if (effect?.type === 'catalog') checks.action(effect.key)
    host.present()
  }
  return { menu, storage, store, calls, host, checks, send, tick(n) { now += n; t.mock.timers.tick(n) } }
}

test('SHOP-04 a stale review, pad, new source or lost focus cannot authorize a transfer', async t => {
  const { checks, menu, calls, send, host, store } = setup(t)
  menu.show('catalogChecks')
  send('click-catalogOnce')
  assert.equal(menu.layer.focus, 'back')
  const old = menu.layer.action
  send('select', true)
  assert.equal(menu.layer.key, 'catalogChecks')
  send('click-catalogOnce')
  send('click-' + old)
  assert.equal(menu.layer.key, 'catalogReview')
  host.blurred = true
  checks.sync()
  host.blurred = false
  assert.equal(menu.layer.key, 'catalogChecks')
  send('click-catalogOnce')
  store.shop = { ...shop }
  send('click-' + menu.layer.action)
  assert.equal(calls.length, 0)
  assert.equal(menu.layer.key, 'catalogChecks')
  send('click-catalogOnce')
  send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(calls.length, 1)
  assert.ok(calls[0].permit(entry))
  assert.equal(checks.status, 'Off')
})

test('SHOP-16 a daily check waits for Home, pauses in menus and throttles failed attempts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t)
  const { checks, menu, store, tick, host, send } = h
  checks.sync()
  tick(day)
  assert.equal(checks.finished, undefined)
  checks.schedule.save(review, day)
  let attempts = 0
  store.refresh = async () => { attempts++; throw new Error('Network') }
  checks.sync()
  tick(1499)
  assert.equal(attempts, 0)
  menu.show('catalogChecks')
  checks.sync()
  tick(day)
  assert.equal(attempts, 0)
  send('back')
  tick(1499)
  assert.equal(attempts, 0)
  tick(1)
  await checks.finished
  assert.equal(attempts, 1)
  assert.match(checks.message, /unchanged/)
  tick(day - 1)
  assert.equal(attempts, 1)
  tick(1)
  await checks.finished
  assert.equal(attempts, 2)
  store.shop = { ...shop, items: {} }
  assert.equal(checks.status, 'Sources changed')
  tick(day * 2)
  assert.equal(attempts, 2)
  store.shop = shop
  host.blurred = true
  checks.sync()
  tick(day)
  assert.equal(attempts, 2)
  menu.show('catalogChecks')
  host.blurred = false
  send('click-catalogDaily')
  assert.equal(checks.status, 'Off')
  send('back')
  tick(day * 3)
  assert.equal(attempts, 2)
})

test('SHOP-04 a live request ends on Stop, exit, lost focus, shutdown or software work', async t => {
  for (const mode of ['stop', 'back', 'focus', 'close', 'software']) {
    const { checks, menu, host, store, send } = setup(t)
    let finish, request
    store.refresh = options => new Promise(resolve => { request = options; finish = resolve })
    menu.show('catalogChecks')
    send('click-catalogDaily')
    send('click-' + menu.layer.action)
    assert.equal(checks.status, 'On')
    assert.ok(request.active())
    assert.equal(menu.layer.focus, 'catalogStop')
    if (mode === 'close') checks.close()
    if (mode === 'focus') host.blurred = true
    if (mode === 'stop') send('select')
    if (mode === 'back') send('back')
    if (mode === 'software') menu.software.busy = true
    checks.sync()
    assert.ok(!checks.busy && !request.active() && request.signal.aborted)
    finish(true)
    await checks.finished
    assert.match(checks.message, /stopped/)
  }
})
