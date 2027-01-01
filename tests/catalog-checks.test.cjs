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
    { packageID: 'example.two' }, { rolling: true }]) {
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

test('SHOP-16 a version stamp speeds up only an existing consent and keeps its high water mark', () => {
  const slot = 'galleryChecks'
  const storage = { values: {}, write() {} }
  const open = version => new CatalogSchedule(storage, slot, version)
  const original = open('3.0.2')
  assert.equal(original.afterUpgrade, false)
  original.save(review, day)
  assert.deepEqual(Object.keys(storage.values[slot]).sort(), ['attempt', 'format', 'scope'])
  assert.equal(open('3.0.2').delay(review, day, day), day)
  const next = open('3.0.3')
  assert.equal(next.delay(review, day, day), 0)
  assert.equal(next.delay({ scope: 'other' }, day, day), undefined)
  assert.equal(next.delay(review, NaN, day), undefined)
  const before = structuredClone(storage.values)
  storage.write = () => { throw new Error('Full') }
  assert.throws(() => next.save(review, day + 1), /Full/)
  assert.deepEqual(storage.values, before)
  storage.write = () => {}
  next.save(review, day + 1)
  assert.equal(open('3.0.3').delay(review, day, day + 1), day)
  assert.throws(() => original.save(review, day), /settings/)
  open('3.0.2').save(review, day + 2)
  assert.equal(open('3.0.3').afterUpgrade, false)
  assert.equal(open('3.0.10').afterUpgrade, true)
  storage.values.galleryChecksVersion = 'damaged'
  assert.equal(open('3.0.3').delay(review, day, day + 2), day)
  delete storage.values.galleryChecksVersion
  assert.equal(open('3.0.3').delay(review, day, day + 2), 0)
  open('3.0.3').save(null, day + 2)
  assert.deepEqual(storage.values, {})
  assert.equal(open('3.0.4').delay(review, day, day * 5), undefined)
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

test('SHOP-04 opening checks from a shelf cannot grant consent and publication reconciles the cursor', async t => {
  const { menu, store, calls, checks, send } = setup(t)
  const other = { ...item, id: 'example.other', label: 'Other', packageID: 'example.other' }
  const entries = [item, other]
  let number = 0
  const edition = ids => ({ ...shop, art: {}, items: Object.fromEntries(ids.map(i => [i.id, i])),
    shelves: [{ name: 'Featured ' + ++number, ids: ids.map(i => i.id) }] })
  function publish(ids) {
    store.shop = edition(ids)
    menu.home.shops = [store.shop]
  }
  publish(entries)
  send('shop')
  send('select')
  send('right')
  assert.equal(menu.layer.focus, 'item-1')
  send('up', true)
  assert.equal(menu.view().panel.shop.tool, 'wish')
  send('right', true)
  assert.equal(menu.view().panel.shop.tool, 'refresh')
  send('select', true)
  assert.equal(menu.layer.key, 'catalogChecks')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(calls.length, 0)
  send('back', true)
  assert.equal(menu.layer.focus, 'item-1')
  assert.equal(menu.layer.tool, undefined)
  send('close', true)
  assert.equal(menu.layer.key, 'catalogChecks')
  assert.equal(menu.layer.focus, 'back')
  send('click-catalogOnce', true)
  assert.equal(menu.layer.key, 'catalogChecks')
  send('back')
  send('click-checkShop')
  assert.equal(menu.layer.focus, 'catalogOnce')
  send('select')
  assert.equal(menu.layer.key, 'catalogReview')
  assert.equal(menu.layer.focus, 'back')
  send('back')
  assert.equal(calls.length, 0)
  const update = async ids => {
    const previous = store.shop
    store.refresh = async options => {
      assert.ok(options.active())
      calls.push(options)
      publish(ids)
      return true
    }
    send('click-catalogOnce')
    send('click-' + menu.layer.action)
    await checks.finished
    send('back')
    assert.equal(menu.layer.key, 'browseShop')
    assert.ok(!menu.shops.positions.has(previous))
  }
  await update([other, item])
  assert.equal(menu.layer.focus, 'item-0')
  assert.equal(menu.view().panel.shop.cards[0].label, 'Other')
  send('right')
  send('close')
  await update([])
  assert.equal(menu.layer.focus, 'checkShop')
  send('right')
  menu.shops.sync()
  assert.equal(menu.layer.focus, 'back')
  send('left')
  send('select')
  await update([item])
  assert.equal(menu.layer.focus, 'item-0')
  assert.equal(calls.length, 3)
  assert.equal(checks.status, 'Off')
})

test('SHOP-04 the last accepted shelf stays available until a fresh check, even across cancellation', async t => {
  const { checks, menu, store, send, storage } = setup(t)
  store.shop = { ...shop, art: {}, shelves: [{ name: 'One', ids: [item.id] }] }
  menu.home.shops = [store.shop]
  store.checked = day
  send('shop')
  send('select')
  const shelf = () => menu.view().panel.shop
  const check = async mode => {
    send('click-checkShop')
    send('click-catalogOnce')
    store.refresh = async options => {
      if (mode === 'cancel') await new Promise(resolve => options.signal.addEventListener('abort', resolve))
      if (mode === 'quota') throw new (require('../src/updates/github.cjs').GitHubRateLimit)()
      if (mode !== 'same') throw new Error('Offline')
      store.checked = options.now()
      return false
    }
    send('click-' + menu.layer.action)
    assert.equal(menu.layer.focus, 'catalogStop')
    if (mode === 'cancel') send('select')
    await checks.finished
    if (mode === 'quota') assert.match(checks.message, /request limit.*later.*unchanged/)
    send('back')
    assert.equal(shelf().cards[0].label, 'One')
  }
  assert.equal(shelf().checked, day)
  const previous = structuredClone(storage.values)
  await check('cancel')
  assert.equal(shelf().checked, day)
  await check('fail')
  assert.equal(shelf().stale, true)
  await check('quota')
  assert.equal(shelf().stale, true)
  assert.equal(shelf().checked, undefined)
  await check('cancel')
  assert.equal(shelf().stale, true)
  assert.deepEqual(storage.values, previous)
  await check('same')
  assert.equal(shelf().stale, false)
  assert.equal(shelf().checked, 2 * day)
  store.checked = Number.MAX_SAFE_INTEGER
  assert.equal(shelf().checked, undefined)
  store.blocked = true
  assert.equal(shelf().stale, true)
})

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

test('SHOP-16 after upgrading an opted-in catalog gets one early check on idle Home, even offline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { storage, checks, menu, store, tick, host } = setup(t)
  store.checked = day * 2
  storage.values.galleryChecks = { format: 1, scope: review.scope, attempt: store.checked }
  let attempts = 0
  store.refresh = async () => { attempts++; throw new Error('Offline') }
  menu.suspended = true
  checks.sync()
  tick(5000)
  menu.suspended = false
  host.blurred = true
  checks.sync()
  tick(5000)
  assert.equal(attempts, 0)
  host.blurred = false
  checks.sync()
  tick(1499)
  assert.equal(attempts, 0)
  tick(1)
  await checks.finished
  assert.equal(attempts, 1)
  assert.equal(menu.layer, undefined)
  assert.equal(new CatalogSchedule(storage).afterUpgrade, false)
  checks.sync()
  tick(day - 1)
  assert.equal(attempts, 1)
  tick(1)
  await checks.finished
  assert.equal(attempts, 2)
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
  assert.deepEqual(checks.freshness(shop), { stale: true })
  tick(day - 1)
  assert.equal(attempts, 1)
  tick(1)
  await checks.finished
  assert.equal(attempts, 2)
  store.shop = { ...shop, items: {} }
  assert.equal(checks.freshness(store.shop), undefined)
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

function multiple(t) {
  const { shopKey } = require('../src/updates/approvals.cjs')
  const { publicSlots } = require('../src/runtime/shop-permissions.cjs')
  const { first } = require('./storefront.cjs')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t)
  const { menu, checks, storage } = h
  checks.gallery = undefined
  const calls = [], stores = []
  for (let i = 0; i < 4; i++) {
    const revision = { ...first, source: first.source + i, repository: String(700 + i) }
    const key = shopKey(revision)
    const remote = { ...shop, id: 'example.market', name: 'Market ' + i, key, channel: 'public' }
    const slot = publicSlots(revision).checks
    const schedule = new CatalogSchedule(storage, slot)
    const review = sourceReview(remote, revision)
    if (i < 3) schedule.save(review, 2)
    const store = { key, revision, shop: remote, checked: 10 - i, slot, async refresh(options) {
      calls.push(i)
      assert.equal(options.active(), true)
      assert.equal(options.permit(entry), true)
      return false
    } }
    stores.push(store)
    menu.home.shops.push(remote)
  }
  checks.subscriptions = { reader: assert.fail,
    displays: () => stores.map(store => ({ descriptor: { key: store.key, available: true } })),
    store: key => stores.find(store => store.key === key) }
  return { ...h, stores, calls }
}

test('SHOP-16 a recent upgraded shop takes one of two places without acquiring new scope', async t => {
  const { checks, stores, storage, tick, calls } = multiple(t)
  const [fresh, changed, stale, off] = stores
  fresh.checked = 2 * day
  for (const store of [fresh, changed, off]) storage.values[store.slot + 'Version'] = '3.0.2'
  changed.shop = { ...changed.shop, items: {} }
  checks.sync()
  tick(1500)
  await checks.finished
  assert.deepEqual(calls, [0, 2])
  assert.equal(storage.values[fresh.slot + 'Version'], require('../package.json').version)
  assert.equal(storage.values[changed.slot + 'Version'], '3.0.2')
  assert.equal(storage.values[off.slot], undefined)
  assert.ok(storage.values[stale.slot].attempt > 2)
  tick(6000)
  assert.deepEqual(calls, [0, 2])
})

test('SHOP-16 a single approved check satisfies an upgrade without enabling any other shop', async t => {
  const { checks, menu, storage, send, calls, tick, store } = setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  storage.values.galleryChecks = { format: 1, scope: review.scope, attempt: day }
  store.checked = 2 * day
  menu.show('catalogChecks')
  send('click-catalogOnce')
  send('back')
  assert.equal(checks.schedule.afterUpgrade, true)
  send('click-catalogOnce')
  send('click-' + menu.layer.action)
  await checks.finished
  assert.equal(calls.length, 1)
  assert.equal(checks.schedule.afterUpgrade, false)
  send('back')
  tick(6000)
  assert.equal(calls.length, 1)
})

test('SHOP-16 a failed scheduled check marks only its exact subscription', async t => {
  const { checks, stores, tick } = multiple(t)
  const failing = stores[2]
  failing.refresh = async () => { throw new Error('Offline') }
  checks.sync()
  tick(1500)
  await checks.finished
  assert.deepEqual(checks.freshness(failing.shop), { stale: true })
  assert.deepEqual(checks.freshness(stores[1].shop), { checked: stores[1].checked })
  assert.equal(checks.freshness({ ...failing.shop }), undefined)
  failing.instance = 'replacement'
  assert.deepEqual(checks.freshness(failing.shop), { checked: failing.checked })
})

test('SHOP-16 one Home pass checks two oldest approved shops and shares one four-listing budget', async t => {
  const { menu, checks, calls, tick, send, stores, storage } = multiple(t)
  const budgets = []
  checks.previews.warm = async (shop, options, budget) => {
    budgets.push(budget.remaining)
    budget.remaining = Math.max(0, budget.remaining - 3)
  }
  checks.sync()
  tick(1499)
  assert.deepEqual(calls, [])
  tick(1)
  await checks.finished
  assert.deepEqual(calls, [2, 1])
  assert.deepEqual(budgets, [4, 1])
  assert.equal(storage.values[stores[0].slot].attempt, 2)
  assert.equal(storage.values[stores[3].slot], undefined)
  tick(60000)
  assert.deepEqual(calls, [2, 1])
  menu.show('shops')
  checks.sync()
  send('back')
  tick(1500)
  await checks.finished
  assert.deepEqual(calls, [2, 1, 0])
  assert.deepEqual(budgets, [4, 1, 4])
  assert.equal(storage.values.galleryChecks, undefined)
})

test('SHOP-16 leaving Home aborts the whole pass and consumes only the attempted schedule', async t => {
  const { menu, checks, tick, stores, storage, calls } = multiple(t)
  let finish, first
  stores[2].refresh = options => new Promise(resolve => { finish = resolve; first = options })
  checks.sync()
  tick(1500)
  assert.ok(first.active())
  menu.show('shops')
  checks.sync()
  assert.ok(first.signal.aborted)
  finish(true)
  await checks.finished
  assert.deepEqual(calls, [])
  assert.equal(storage.values[stores[1].slot].attempt, 2)
  assert.ok(storage.values[stores[2].slot].attempt > 2)
})

test('SHOP-16 daily review and offline revocation are scoped to the selected subscription', async t => {
  const { menu, checks, stores, storage, send, calls } = multiple(t)
  const store = stores[3]
  menu.home.publicShops = { descriptors: stores.map(s => ({ key: s.key, version: '1', name: 'Example',
    available: true, repairable: true, source: s.revision.source })) }
  menu.show('shops', { kind: 'public', source: store.key })
  send('click-catalogChecks')
  assert.equal(checks.status, 'Off')
  send('click-catalogDaily')
  assert.equal(menu.layer.focus, 'back')
  assert.equal(menu.layer.sources[0].source, store.revision.source)
  send('click-' + menu.layer.action)
  await checks.finished
  assert.deepEqual(calls, [3])
  assert.equal(checks.status, 'On')
  assert.equal(storage.values[stores[0].slot].attempt, 2)
  checks.reader = null
  send('click-catalogDaily')
  assert.equal(storage.values[store.slot], undefined)
  assert.equal(storage.values[store.slot + 'Version'], undefined)
  assert.equal(checks.status, 'Off')
  assert.deepEqual(calls, [3])
})

test('SHOP-16 exclude gated, unidentified, folder and unpinned entries from source permission', () => {
  const ineligible = [{ ...item, folder: 'Test' }, { ...item, identity: undefined },
    { ...item, commit: undefined }, { ...item, access: { type: 'purchase' } }, { ...item, packageID: null }]
  const result = sourceReview({ ...shop, items: [item, ...ineligible] })
  assert.equal(result.sources.length, 2)
  assert.ok(ineligible.every(entry => !result.permit(entry)))
})

test('SHOP-04 explain declared history failures and never display a remote error verbatim', async t => {
  const { SourceMoveError } = require('../src/packages/source-moves.cjs')
  const { checks, menu, store, send } = setup(t)
  menu.show('catalogChecks')
  for (const [error, hint] of [[new SourceMoveError('evidence'), /refresh the original shop/],
    [new SourceMoveError('history'), /without a matching declaration/],
    [new SourceMoveError(), /TeleOS-Source-Moves/], [new Error('Visit example.invalid'), /Couldn’t verify/]]) {
    store.refresh = async () => { throw error }
    send('click-catalogOnce')
    send('click-' + menu.layer.action)
    await checks.finished
    assert.match(checks.message, hint)
    assert.match(checks.message, /unchanged/)
    assert.doesNotMatch(checks.message, /example.invalid/)
  }
})
