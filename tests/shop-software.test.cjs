'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { SoftwareUpdates } = require('../src/updates/software.cjs')
const { exported } = require('./activate.cjs')
const { source, mapping } = require('./public-package.cjs')
const { game } = require('./public-gallery.cjs')

const next = 'd'.repeat(40)
const day = 86400000

async function session(t, controller = false, login) {
  const h = await exported(t, controller)
  const installed = await h.install()
  h.reopen()
  const { revision, listing } = h.event
  const state = {
    now: day, verified: 0, direct: 0,
    route: { revision, listing, spec: { ...h.api.spec, commit: next } }
  }
  function supply(options = {}) {
    const manifest = controller ? Buffer.from(mapping.toString().replace('1.2', '1.4')) :
      game('1.3', undefined, '<minimumTeleOSVersion>3.0</minimumTeleOSVersion>')
    state.api = source({ controller, revision: { commit: next }, manifest, ...options })
    return state.api
  }
  const api = supply()
  const catalog = {
    lookup: id => id === installed.id && state.route,
    reader: () => state.api?.reader,
    async verify(item, options) {
      assert.equal(item.id, installed.id)
      assert.equal(options.reader, state.api.reader)
      assert.ok(options.active() && !options.signal.aborted)
      state.verified++
      await state.verify?.(options)
    }
  }
  const start = () => new SoftwareUpdates(h.library, { version: '0.0.0', now: () => state.now,
    repository() { state.direct++ }, login, catalog, allowed: () => true, changed() {} })
  const software = start()
  return { ...h, installed, software, item: software.items[0], api, start, state, supply }
}

for (const controller of [true, false]) {
  test('UPD-02 check only the reviewed ' + (controller ? 'mapping' : 'game') + ' declaration', async t => {
    const { installed, software, item, api, start, state, storage } = await session(t, controller)
    assert.equal(software.detail(item).policy, 'Reviewed shop versions')
    assert.equal(software.detail(item).status, 'Installed')
    assert.ok(!await software.daily())
    assert.equal(state.verified, 0)
    assert.equal(api.requests.length, 0)
    assert.ok(await software.approve(software.review(true)))
    assert.equal(state.direct, 0)
    assert.equal(state.verified, 1)
    assert.equal(api.requests.length, 1)
    const [request] = api.requests
    assert.equal(request.pin, next)
    assert.equal(request.previous, installed.commit)
    assert.equal(request.branch, installed.branch)
    assert.equal(request.source, installed.source)
    assert.deepEqual(api.reads, [controller ? 'Game/Controller.xml' : 'Game/cartridge.xml'])
    assert.deepEqual(api.transfers, [])
    assert.equal(software.detail(item).pending.commit, next)
    assert.equal(software.shopOffer(state.route.spec).commit, next)
    assert.equal(software.shopOffer({ ...state.route.spec }), undefined)
    assert.equal(software.detail(item).requires, controller ? null : '3.0')
    assert.equal(software.count, 1)
    assert.equal(storage.values.shopReceipts.entries[0].commit, installed.commit)
    assert.ok(software.toggle(item, 'mute'))
    assert.equal(software.count, 0)
    assert.ok(software.toggle(item, 'hide'))
    assert.equal(software.shopOffer(state.route.spec).commit, next)
    const reopened = start()
    assert.ok(reopened.detail(reopened.items[0]).hidden)
    state.now += day
    assert.ok(await reopened.daily())
    assert.equal(api.requests.length, 2)
    state.route = { ...state.route, revision: { ...state.route.revision, commit: '6'.repeat(40) } }
    state.now += day
    assert.ok(!await reopened.daily())
    assert.ok(reopened.changedSources)
    const current = reopened.detail(reopened.items[0])
    assert.ok(current.muted && !current.pending && !current.automatic)
    assert.equal(reopened.shopOffer(state.route.spec), undefined)
    assert.ok(!await start().daily())
    assert.equal(api.requests.length, 2)
  })
}

test('UPD-08 no package request on the same pin, changed shop, lost reader or canceled check', async t => {
  const { software, state, installed, api } = await session(t)
  const route = state.route
  state.route = { ...route, spec: { ...route.spec, commit: installed.commit } }
  software.refresh()
  assert.ok(await software.approve(software.review()))
  assert.equal(software.detail(software.items[0]).status, 'Up to date')
  state.route = route
  software.refresh()
  state.verify = () => { throw new Error('Changed') }
  assert.ok(await software.approve(software.review()))
  assert.ok(software.detail(software.items[0]).issue)
  state.verify = () => software.stop()
  assert.ok(!await software.approve(software.review()))
  state.verify = () => { state.route = null }
  assert.ok(!await software.approve(software.review()))
  state.route = route
  state.api = null
  assert.equal(software.review(), undefined)
  assert.equal(api.requests.length, 0)
  assert.equal(state.direct, 0)
})

test('UPD-08 reject a stale, sideways or changed release and never consult a direct channel', async t => {
  const { software, state, item, supply } = await session(t)
  for (const overrides of [{ manifest: game('0.9') }, { revision: { commit: next, branch: 'test' } },
    { revision: { commit: next, owner: '6' } }, { revision: { commit: '8'.repeat(40) } },
    { manifest: game('2', 'other.id') }, { recheck() { throw new Error('Shifted') } }]) {
    const api = supply(overrides)
    assert.ok(await software.approve(software.review()))
    assert.ok(software.detail(item).issue)
    assert.equal(software.count, 0)
    assert.equal(api.transfers.length, 0)
  }
  assert.equal(state.direct, 0)
})

test('SHOP-07 a checked recommendation can show a direct update on the shelf without changing Settings', async t => {
  const { repository, next } = require('./repository.cjs')
  for (const controller of [false, true]) {
    const h = await exported(t, controller)
    const api = repository({ controller })
    const first = await api.request()
    const installed = await h.install({}, first.download, first.event)
    h.reopen()
    const software = new SoftwareUpdates(h.library, { repository: assert.fail, allowed: () => true, changed: assert.fail })
    const { owner, repository: number, kind, id, branch, source, digest, version } = installed
    const spec = { rolling: true, identity: { owner, repository: number }, expectedID: id, repository: source, kind,
      review: [branch, next, digest, null], commit: next }
    const details = { manifest: digest, version }
    const before = structuredClone(h.storage.values)
    assert.equal(software.count, 0)
    assert.deepEqual(software.shopOffer(spec, details),
      { commit: next, installed: installed.commit, direct: true, version })
    assert.equal(software.shopOffer(spec), undefined)
    assert.equal(software.shopOffer(spec, { ...details, manifest: 'b'.repeat(64) }), undefined)
    for (const change of [{ expectedID: 'example.other' }, { repository: source + '-fork' }, { rolling: false },
      { commit: installed.commit }, { review: ['main-old', next, digest, null] }]) {
      assert.equal(software.shopOffer({ ...spec, ...change }, details), undefined)
    }
    assert.equal(software.count, 0)
    assert.deepEqual(h.storage.values, before)
    h.channels.read = () => 'pinned'
    software.refresh()
    assert.equal(software.shopOffer(spec, details), undefined)
  }
})

test('UPD-02 never use a GitHub CLI approval for a shop or its pinned packages', async t => {
  for (const controller of [false, true]) {
    let signed = 0
    const login = { approval: new AbortController().signal, withRepository() { signed++ } }
    const { software, state, api } = await session(t, controller, login)
    assert.ok(software.loginEnabled)
    const request = software.review(true)
    assert.equal(request.authenticated, false)
    assert.ok(await software.approve(request))
    state.now += day
    assert.ok(await software.daily())
    assert.equal(signed, 0)
    assert.equal(state.direct, 0)
    assert.equal(state.verified, 2)
    assert.equal(api.requests.length, 2)
    for (const call of api.requests) {
      assert.equal(call.send, undefined)
      assert.equal(call.login, undefined)
      assert.equal(call.pin, next)
    }
  }
})
