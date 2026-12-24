'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { SoftwareUpdates } = require('../src/updates/software.cjs')
const { GitHubAccess } = require('../src/host/github-cli.cjs')
const { libraryFixture, source, padSource } = require('./update-fixture.cjs')

const day = 86400000
const tip = 'c'.repeat(40)

function session(t, login) {
  const fixture = libraryFixture(t)
  const { storage, library } = fixture
  const state = { now: day, home: true, attempts: 0, changes: 0, responses: { game: {}, controller: {} } }
  const calls = []
  const options = {
    login,
    version: '0.0.0',
    now: () => state.now,
    changed() { state.changes++ },
    allowed: () => state.home,
    repository(selected, signal, send) {
      const { kind, source } = selected
      const branch = { owner: '32', repository: '78', branch: 'main', source, commit: tip }
      calls.push({ ...selected, signal, ...(send && { signed: true }) })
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

test('UPD-02 group the review display only, then recheck each source before approval and lookup', async t => {
  const { software, library, calls, folder, padFile } = session(t)
  const pad = path.dirname(padFile)
  const markers = new Map([[folder, 'direct'], [pad, 'direct']])
  const groups = [], reads = []
  library.channels.scan = folders => {
    groups.push(folders)
    return new Map(markers)
  }
  library.channels.read = name => {
    reads.push(name)
    return markers.get(name)
  }
  const request = software.review()
  assert.deepEqual(groups, [[folder, pad]])
  assert.deepEqual(reads, [])
  markers.set(pad, 'pinned')
  assert.equal(await software.approve(request), false)
  assert.deepEqual(reads, [folder, pad])
  assert.equal(calls.length, 0)
  assert.equal(software.review(), undefined)
  markers.set(pad, 'direct')
  reads.length = 0
  assert.ok(await software.approve(software.review()))
  assert.equal(groups.length, 3)
  assert.deepEqual(reads, [folder, pad, folder, pad, folder, pad])
  assert.equal(calls.length, 2)
  reads.length = 0
  assert.equal(software.review(false, software.items[0]).items.length, 1)
  assert.deepEqual(reads, [folder])
  assert.equal(groups.length, 3)
})

test('UPD-08 an incomplete or stale review scan cannot authorize a check', async t => {
  const { software, library, calls, folder, gameFile, padFile } = session(t)
  const markers = new Map([[folder, 'direct'], [path.dirname(padFile), 'direct']])
  const original = fs.readFileSync(gameFile)
  let reads = 0
  library.channels.read = () => { reads++; return 'direct' }
  for (const result of [undefined, {}, new Map([[folder, 'direct']])]) {
    library.channels.scan = () => result
    assert.equal(software.review(), undefined)
  }
  library.channels.scan = () => { throw new Error('No helper') }
  assert.equal(software.review(), undefined)
  library.channels.scan = () => {
    fs.appendFileSync(gameFile, '\n')
    return markers
  }
  assert.equal(software.review(), undefined)
  fs.writeFileSync(gameFile, original)
  library.channels.scan = () => {
    fs.mkdirSync(path.join(folder, '.git'))
    return markers
  }
  assert.equal(software.review(), undefined)
  fs.rmdirSync(path.join(folder, '.git'))
  library.channels.scan = () => {
    fs.renameSync(folder, folder + '-previous')
    fs.mkdirSync(folder)
    fs.writeFileSync(gameFile, original)
    return markers
  }
  assert.equal(software.review(), undefined)
  assert.equal(software.scan.review([]), false)
  assert.equal(software.scan.review([{ ...software.items[0] }]), false)
  assert.equal(reads, 0)
  assert.equal(calls.length, 0)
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

test('UPD-02 approvals cannot switch identity between review and check, or survive access revocation', async t => {
  const signal = new AbortController().signal
  const login = new GitHubAccess(() => Buffer.from('test-login'), assert.fail)
  const { software, calls, storage } = session(t, login)
  const prior = software.review()
  assert.equal(prior.authenticated, false)
  await login.enable(signal)
  assert.equal(await software.approve(prior), false)
  const signed = software.review(true)
  assert.equal(signed.authenticated, true)
  login.disable()
  assert.equal(await software.approve(signed), false)
  assert.equal(software.automatic, false)
  await login.enable(signal)
  const original = software.review()
  await login.enable(signal)
  assert.equal(await software.approve(original), false)
  assert.equal(calls.length, 0)
  assert.ok(await software.approve(software.review()))
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.signed && c.signal.aborted))
  assert.doesNotMatch(JSON.stringify(storage.values), /test-login|authenticated|authorization/i)
  login.disable()
  assert.ok(await software.approve(software.review()))
  assert.equal(calls.length, 4)
  assert.ok(calls.slice(2).every(c => !c.signed))
})

test('UPD-02 automatic checks and CLI access remain independent and failed login never retries anonymously', async t => {
  const credentials = [true, true, false, true, true]
  const login = new GitHubAccess(() => Buffer.from(credentials.shift() ? 'test-login' : ''), assert.fail)
  const { software, calls, state, storage } = session(t, login)
  assert.ok(await software.approve(software.review(true)))
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => !c.signed))
  await login.enable(new AbortController().signal)
  assert.equal(await software.daily(), false)
  state.now += day
  assert.ok(await software.daily())
  assert.equal(calls.length, 3)
  assert.ok(calls[2].signed)
  assert.match(software.message, /couldn’t be checked/)
  assert.doesNotMatch(JSON.stringify(storage.values), /test-login/)
  assert.ok(await software.approve(software.review()))
  assert.ok(calls.slice(2).every(c => c.signed))
  assert.equal(credentials.length, 0)
  login.disable()
  assert.ok(software.automatic)
  state.now += day
  assert.ok(await software.daily())
  assert.equal(calls.length, 7)
  assert.ok(calls.slice(-2).every(c => !c.signed))
})

test('UPD-02 Stop or revocation during CLI lookup makes no request or partial change', async t => {
  for (const revoke of [true, false]) {
    let finish
    let waiting = false
    const login = new GitHubAccess(() => waiting ? new Promise(resolve => { finish = resolve }) :
      Buffer.from('test-login'), assert.fail)
    await login.enable(new AbortController().signal)
    const { software, calls, storage } = session(t, login)
    const before = JSON.stringify(storage.values)
    waiting = true
    const job = software.approve(software.review())
    if (revoke) login.disable()
    else software.stop()
    const bytes = Buffer.from('test-login')
    finish(bytes)
    assert.equal(await job, false)
    assert.ok(bytes.every(c => !c))
    assert.equal(calls.length, 0)
    assert.equal(software.last, null)
    assert.equal(JSON.stringify(storage.values), before)
  }
})
