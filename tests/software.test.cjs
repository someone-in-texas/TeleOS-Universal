'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { SoftwareUpdates } = require('../src/updates/software.cjs')
const { libraryFixture, source, padSource } = require('./update-fixture.cjs')

const day = 86400000
const tip = 'c'.repeat(40)

function session(t) {
  const fixture = libraryFixture(t)
  const { storage, library } = fixture
  const state = { now: day, home: true, attempts: 0, changes: 0, responses: { game: {}, controller: {} } }
  const calls = []
  const options = {
    version: '0.0.0',
    now: () => state.now,
    changed() { state.changes++ },
    allowed: () => state.home,
    repository(selected, signal) {
      const { kind, source } = selected
      const branch = { owner: '32', repository: '78', branch: 'main', source, commit: tip }
      calls.push({ ...selected, signal })
      const item = state.software.items.find(i => i.kind === kind)
      return {
        select: () => branch,
        async inspect() {
          state.attempts++
          const change = state.responses[kind]
          if (typeof change === 'function') await change(signal)
          return { ...item, ...branch, digest: 'b'.repeat(64), version: '2', ...change }
        }
      }
    }
  }
  function relaunch() { return state.software = new SoftwareUpdates(library, options) }
  const software = relaunch()
  return { ...fixture, storage, library, software, state, calls, relaunch }
}

test('UPD-02 offline until exact one-use review, including when a different source appears', async t => {
  const { software, state, calls, storage } = session(t)
  assert.equal(software.automatic, false)
  assert.equal(software.busy, false)
  assert.equal(software.last, null)
  assert.equal(software.badge, '')
  assert.ok(!await software.daily())
  const original = software.review()
  assert.equal(original.items.length, 2)
  assert.ok(!await software.approve({ ...original }))
  assert.ok(!await software.approve(original))
  const stale = software.review()
  software.refresh()
  assert.ok(!await software.approve(stale))
  const request = software.review(false, software.items[1])
  assert.equal(request.items.length, 1)
  assert.ok(Object.isFrozen(request.items))
  assert.ok(!await software.daily())
  assert.equal(calls.length, 0)
  assert.ok(await software.approve(request))
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { source: padSource, kind: 'controller', signal: calls[0].signal })
  assert.ok(!await software.approve(request))
  assert.equal(software.badge, '1 update')
  assert.equal(software.last, state.now)
  assert.equal(software.automatic, false)
  assert.equal(software.detail(software.items[0]).status, 'Installed')
  assert.equal(software.detail(software.items[1]).status, 'Update to 2')
  assert.ok(!JSON.stringify(storage.values.updates).includes(padSource))
  assert.equal(state.changes, 2)
})

test('UPD-02 select daily access separately, require Home and 24 hours, never add a new source silently', async t => {
  const { software, state, calls, relaunch, catalog, home } = session(t)
  const original = home.profiles
  home.profiles = []
  software.refresh()
  assert.equal(software.items.length, 1)
  assert.ok(await software.approve(software.review(true)))
  assert.equal(calls[0].source, source)
  assert.equal(software.automatic, true)
  assert.equal(software.count, 1)
  state.now += day - 1
  home.profiles = catalog.refresh().profiles
  assert.equal(original.length, home.profiles.length)
  const next = relaunch()
  assert.equal(next.items.length, 2)
  assert.equal(next.detail(next.items[1]).automatic, false)
  assert.equal(next.badge, '1 update')
  assert.ok(!await next.daily())
  state.home = false
  state.now++
  assert.ok(!await next.daily())
  assert.equal(next.review(), undefined)
  state.home = true
  assert.ok(await next.daily())
  assert.deepEqual(calls.map(item => item.source), [source, source])
  assert.ok(!await next.daily())
  assert.ok(next.disable())
  state.now += day
  assert.ok(!await relaunch().daily())
})

test('UPD-03 hide one normalized version independently of mute, retain a future minimum and current game', async t => {
  const { software, library, state, relaunch } = session(t)
  const game = software.items[0]
  state.responses.game = { version: '2+one', minimum: '12', network: 'https', policy: 'release' }
  assert.ok(!software.toggle(game, 'hide'))
  await software.approve(software.review())
  assert.equal(software.badge, '2 updates')
  assert.equal(software.detail(game).requires, '12')
  assert.equal(software.detail(game).policy, 'Newer versions')
  assert.equal(software.detail(game).pending.policy, 'release')
  assert.equal(software.detail(game).pending.network, 'https')
  assert.equal(library.open(game.id).metadata.version, '1.0')
  assert.ok(software.toggle(game, 'hide'))
  assert.equal(software.count, 1)
  assert.ok(software.toggle(game, 'mute'))
  assert.ok(software.toggle(game, 'hide'))
  assert.equal(software.count, 1)
  assert.ok(software.toggle(game, 'mute'))
  assert.equal(software.count, 2)
  software.toggle(game, 'hide')
  const next = relaunch()
  assert.ok(!next.toggle(game, 'hide'))
  const fresh = next.items[0]
  assert.equal(next.detail(fresh).hidden, true)
  state.responses.game.version = '2.0+two'
  await next.approve(next.review())
  assert.equal(next.count, 1)
  state.responses.game.version = '2.1'
  await next.approve(next.review())
  assert.equal(next.count, 2)
})

test('UPD-02 stop before second reply prevents a partial commit and preserves a newer check', async t => {
  const { software, storage, state, calls } = session(t)
  await software.approve(software.review())
  const before = structuredClone(storage.values)
  const waiting = Promise.withResolvers(), arrived = Promise.withResolvers()
  state.responses.game = { version: '3' }
  state.responses.controller = () => { arrived.resolve(); return waiting.promise }
  const job = software.approve(software.review())
  await arrived.promise
  assert.equal(software.busy, true)
  assert.equal(software.review(), undefined)
  assert.ok(!software.toggle(software.items[0], 'mute'))
  software.stop()
  assert.equal(calls.at(-1).signal.aborted, true)
  assert.equal(software.busy, false)
  assert.deepEqual(storage.values, before)
  assert.equal(software.detail(software.items[0]).pending.version, '2')
  state.responses.game = { version: '4' }
  state.responses.controller = {}
  await software.approve(software.review())
  waiting.resolve()
  assert.ok(!await job)
  assert.equal(software.detail(software.items[0]).pending.version, '4')
})

test('UPD-01 cancel on late file changes, a launch or a stale review', async t => {
  const { software, state, storage, gameFile, xml, calls } = session(t)
  const review = software.review()
  fs.writeFileSync(gameFile, xml + '\n')
  assert.ok(!await software.approve(review))
  assert.equal(calls.length, 0)
  fs.writeFileSync(gameFile, xml)
  state.responses.game = () => { state.home = false }
  assert.ok(!await software.approve(software.review()))
  assert.equal(calls.length, 1)
  state.home = true
  state.responses.game = {}
  state.responses.controller = () => fs.writeFileSync(gameFile, xml + '\n')
  assert.ok(!await software.approve(software.review()))
  assert.equal(storage.values.updates, undefined)
  assert.equal(software.count, 0)
})

test('UPD-02 failures remove stale offers and display only fixed diagnostics', async t => {
  const { software, state, relaunch, storage } = session(t)
  const game = software.items[0]
  await software.approve(software.review())
  assert.equal(software.count, 2)
  state.responses.game = () => { throw new Error('Confidential service error') }
  await software.approve(software.review(false, game))
  assert.equal(software.count, 1)
  const detail = software.detail(game)
  assert.equal(detail.status, 'Local copy')
  assert.ok(detail.issue)
  assert.ok(!JSON.stringify([detail, software.message]).includes('Confidential'))
  storage.values.updates.checksum = ''
  const broken = relaunch()
  assert.equal(broken.review(), undefined)
  assert.equal(broken.count, 0)
  assert.equal(broken.automatic, false)
  assert.match(broken.message, /records/)
  assert.ok(!await broken.daily())
  assert.equal(storage.values.updates.checksum, '')
})
