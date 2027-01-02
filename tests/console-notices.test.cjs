'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { day, issued, installed, data, release, fixture } = require('./console-notices.cjs')
const { announcement, reviewAnnouncement } = require('../src/updates/announcement.cjs')
const { GitHubRateLimit } = require('../src/updates/github.cjs')
const { requireRelease } = require('../src/updates/system-release.cjs')

test('an advisory covers exactly the reviewed desktop targets and cannot authorize installation', () => {
  for (const target of data.targets) {
    const result = announcement(release())
    reviewAnnouncement(result, null, { ...installed, target }, issued)
    assert.deepEqual(result, data)
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.targets))
    assert.throws(() => requireRelease(result))
  }
  for (const changes of [
    { tag:'main' }, { id: '0' }, { id:'1x' }, { targets:[] }, { targets:['linux-x64','linux-x64'] },
    { targets:['linux-x64','macos-x64'] }, { targets:['windows-x64','linux-x64'] },
    { version:'1234567.12345.123' }, { version:'3.0' }, { version:'3.1.0-rc' }, { version:'3.0.04' },
    { version:'3.0.4+other' }, { build:0 }, { build:true }, { commit:'0'.repeat(40) },
    { commit:'main' }, { minimumBuild:105 }, { library:'unknown' }, { published:0 }, { updated:issued - 1 },
    { kind:'install' }, { kind:'withdrawn' }, { url:'https://example.invalid/' },
    ...['', ' leading', '<script>', 'text\ntext', '\u202e', 'https://example.org', 'a'.repeat(201)].map(summary => ({ summary }))
  ]) assert.throws(() => announcement(release(changes)), JSON.stringify(changes))
})

test('older versions, moved tags, incompatible releases, future dates and withdrawn builds cannot advance', () => {
  const check = (change, prev = null) => reviewAnnouncement(announcement(release(change)), prev,
    { ...installed, target:'linux-x64' }, issued)
  check(installed)
  check({})
  check({}, data)
  for (const change of [{ build:99 }, { version:'3.0.2' }, { build:100 }, { build:100,version:installed.version },
    { commit:installed.commit }, { minimumBuild:101 }, { targets:['linux-arm64'] }, { updated:issued + 1 }]) {
    assert.throws(() => check(change))
  }
  for (const change of [{ id:'1' }, { build:101 }, { version:'3.1.0' }, { commit:'3'.repeat(40) },
    { build:103, commit:'3'.repeat(40) }]) assert.throws(() => check(change, data))
  const withdrawn = { ...data, kind:'withdrawn', summary:'' }
  check(withdrawn, data)
  assert.throws(() => check({}, withdrawn))
  check({ build:103, tag:'v3.0.4+build.103', commit:'3'.repeat(40) }, withdrawn)
})

test('first run checks automatically, including upgrades without a setting, and explicit Off survives builds', async () => {
  const f = fixture({ response:release(installed) })
  let service = await f.open()
  assert.equal(f.calls, 1)
  assert.equal(service.state.automatic, true)
  assert.match(service.state.message, /up to date/)
  assert.equal(service.state.succeeded, f.time)
  f.time += day - 60000
  service = await f.open()
  await service.tick(true)
  assert.equal(f.calls, 1)
  f.time += 60000
  await service.tick(false)
  assert.equal(f.calls, 1)
  f.response = release()
  await service.tick(true)
  assert.equal(f.calls, 2)
  assert.equal(service.state.badge, data.version)
  f.time += day
  service = await f.open()
  assert.equal(f.calls, 3)
  service.automatic(false)
  f.time += day
  f.id = data.commit
  service = await f.open({ version:data.version, build:data.build })
  await service.tick(true)
  assert.equal(service.state.automatic, false)
  assert.equal(f.calls, 3)
  await service.checkNow()
  assert.equal(f.calls, 4)
  assert.equal(service.state.automatic, false)
  await service.automatic(true)
  assert.equal(f.calls, 4)
  assert.equal((await f.open()).state.automatic, true)
})

test('pre-release preferences keep either choice without accepting a previous source as a GitHub response', async () => {
  for (const automatic of [true, false]) {
    const text = JSON.stringify({ format:1, automatic, attempted:issued, succeeded:issued, retry:0,
      failures:0, dismissed:data.build, signed:'test' }) + '\n'
    const f = fixture({ text, online:false })
    const service = await f.open()
    assert.equal(service.state.automatic, automatic)
    assert.equal(service.state.succeeded, null)
    assert.equal(service.state.badge, null)
    assert.equal(f.text, text)
    f.online = true
    await service.tick(true)
    assert.equal(f.calls, Number(automatic))
  }
})

test('a failed early manual check cannot shorten the automatic interval across restarts', async () => {
  const f = fixture({ response: release(installed) })
  const service = await f.open()
  await service.automatic(true)
  const success = f.time
  f.time += 60000
  f.response = Buffer.from('unverified')
  await service.checkNow()
  assert.equal(f.calls, 2)
  assert.equal(service.state.succeeded, success)
  assert.match(service.state.message, /verify/)
  f.time += 5 * 60000
  await service.tick(true)
  await f.open()
  assert.equal(f.calls, 2)
  f.time = success + day - 1
  await f.open()
  assert.equal(f.calls, 2)
  f.response = release({ })
  f.time++
  await f.open()
  assert.equal(f.calls, 3)
  assert.equal(f.service.state.badge, data.version)
})

test('a failed manual check just before the interval still observes the retry delay', async () => {
  const f = fixture()
  const service = await f.open()
  await service.automatic(true)
  f.time += day - 60000
  f.response = Buffer.from('unverified')
  await service.checkNow()
  f.time += 60000
  await f.open()
  assert.equal(f.calls, 2)
  f.time += 4 * 60000
  await f.open()
  assert.equal(f.calls, 3)
})

test('a power-on check needs no idle Home and shares an in-flight request even across immediate play', async () => {
  const f = fixture({ online:false })
  const first = await f.open()
  await first.automatic(true)
  assert.equal(f.calls, 0)
  f.online = true
  const deferred = Promise.withResolvers()
  f.response = deferred.promise
  const launching = f.open()
  await turn()
  const { service } = f
  assert.equal(service.state.busy, true)
  const manual = service.checkNow()
  service.tick(true)
  service.tick(false)
  assert.equal(f.calls, 1)
  assert.equal(service.state.succeeded, null)
  deferred.resolve(release())
  await Promise.all([manual, launching])
  assert.equal(service.state.badge, data.version)
  const next = await f.open()
  assert.equal(f.calls, 1)
  assert.equal(next.state.offer.commit, data.commit)
  next.dismiss(101)
  assert.ok(next.state.badge)
  next.dismiss(data.build)
  const restored = await f.open()
  assert.equal(restored.state.badge, null)
  assert.equal(restored.state.offer.build, data.build)
  f.response = release({ build:103, tag:'v3.0.4+build.103', commit:'3'.repeat(40) })
  await restored.checkNow()
  assert.equal(restored.state.badge, data.version)
})

test('offline startup stays due while playing and reconnects once without resetting preference', async () => {
  const f = fixture({online:false})
  await (await f.open()).automatic(true)
  const service = await f.open()
  assert.match(service.state.message, /Offline/)
  await service.checkNow()
  assert.equal(f.calls, 0)
  f.online = true
  await service.tick(false)
  assert.equal(f.calls, 1)
  await service.tick(false)
  await service.tick(true)
  assert.equal(f.calls, 1)
})

test('each desktop target defers a due launch until connectivity is known and honors a withdrawal', async () => {
  for (const target of data.targets) {
    const f = fixture()
    const offline = await f.open({ target, online: () => { throw new Error('unavailable') } })
    await offline.automatic(true)
    await offline.checkNow()
    await offline.tick(true)
    assert.match(offline.state.message, /Offline/)
    assert.equal(f.calls, 0)
    f.online = undefined
    const playing = await f.open({ target })
    await playing.tick(false)
    assert.equal(f.calls, 0)
    f.online = true
    await playing.tick(false)
    assert.equal(f.calls, 1)
    assert.equal(playing.state.badge, data.version)
    playing.dismiss(data.build)
    const reboot = await f.open({ target })
    assert.equal(reboot.state.badge, null)
    assert.equal(reboot.state.offer.build, data.build)
    assert.equal(f.calls, 1)
    f.response = release({ kind: 'withdrawn', summary: '' })
    f.time += day
    const withdrawn = await f.open({ target })
    assert.equal(f.calls, 2)
    assert.match(withdrawn.state.message, /withdrew/)
    f.response = release()
    await withdrawn.checkNow()
    assert.equal(withdrawn.state.offer, undefined)
    assert.match(withdrawn.state.message, /verify/)
    assert.equal(f.calls, 3)
  }
})

test('failed and interrupted attempts survive reboot with bounded retry and preserve verified success', async () => {
  const f = fixture({response:Buffer.from('invalid')})
  await (await f.open()).automatic(true)
  assert.equal(f.calls, 1)
  for (const minutes of [5,10,20,40,60,60]) {
    const before = f.calls
    f.time += minutes * 60000 - 1
    const service = await f.open()
    assert.equal(service.state.succeeded, null)
    assert.match(service.state.message, /verify/)
    assert.equal(f.calls, before)
    f.time++
    await f.open()
    assert.equal(f.calls, before + 1)
  }
  f.response = release()
  await f.service.checkNow()
  const last = f.service.state.succeeded
  const pending = Promise.withResolvers()
  f.response = pending.promise
  f.time += day
  const first = f.service.tick(true)
  await turn()
  const count = f.calls
  const restored = await f.open()
  assert.equal(f.calls, count)
  pending.resolve(release({ kind:'withdrawn', summary:''}))
  await first
  assert.equal(restored.state.succeeded, last)
  assert.equal(restored.state.badge, null)
  assert.match(restored.state.message, /verify/)
  f.response = release({ kind:'withdrawn', summary:''})
  f.time += 5 * 60000
  await restored.tick(true)
  assert.equal(f.calls, count + 1)
  assert.equal(restored.state.offer, undefined)
  f.response = release()
  const next = await f.open()
  await next.checkNow()
  assert.equal(next.state.offer, undefined)
  assert.match(next.state.message, /verify/)
})

test('rate limits back off for an hour across restarts', async () => {
  const f = fixture({ read:async () => { f.calls++; throw new GitHubRateLimit() } })
  await f.open()
  f.time += 3599999
  await f.open()
  assert.equal(f.calls, 1)
  f.time++
  await f.open()
  assert.equal(f.calls, 2)
})

test('clock changes bound retries and old releases can be checked again without publisher renewal', async () => {
  const f = fixture()
  const service = await f.open({ interval:60000 })
  f.time += 60000
  await service.tick(true)
  assert.equal(f.calls, 2)
  f.time -= 60001
  await f.open()
  await f.open()
  assert.equal(f.calls, 2)
  f.time += 299999
  await f.open()
  assert.equal(f.calls, 2)
  f.time++
  await f.open()
  assert.equal(f.calls, 3)
  f.online = false
  f.time += 7 * day
  const next = await f.open()
  assert.equal(next.state.badge, null)
  assert.equal(f.calls, 3)
  f.online = true
  f.time += 90 * day
  await next.tick(false)
  assert.equal(next.state.badge, data.version)
  assert.equal(f.calls, 4)
})

test('turning off cancels queued and active background work and ignores late completion', async () => {
  const f = fixture({ online:false })
  const service = await f.open()
  f.online = true
  const queued = service.tick(false)
  service.automatic(false)
  await queued
  assert.equal(f.calls, 0)
  const pending = Promise.withResolvers()
  f.response = pending.promise
  const started = service.automatic(true)
  await turn()
  service.automatic(false)
  assert.equal(f.signal.aborted, true)
  pending.resolve(release())
  await started
  const restored = await f.open()
  assert.equal(restored.state.succeeded, null)
  assert.equal(restored.state.automatic, false)
  assert.equal(restored.state.badge, null)
  assert.equal(f.calls, 1)
})

test('ineligible sources, unsupported targets and corrupt local state are manual only', async () => {
  for (const options of [{ eligible:false }, { eligible:undefined }, { eligible:'true' },
    { target:'macos-x64' }, { target:'macos-arm64' }, { target:'linux-ia32' }, { version:'3.0.4-dev' },
    { version:'3.0' }, { build:null }, { build:0 }, { build:'100' },
    { identify:async () => null }, { identify:async () => { throw new Error('changed') } },
    { storage:() => { throw new Error('damaged') } }]) {
    const f = fixture()
    const service = await f.open(options)
    await service.automatic(true)
    await service.checkNow()
    assert.equal(service.state.ready,false)
    assert.equal(service.state.automatic,false)
    assert.equal(f.calls,0)
    assert.equal(f.writes,0)
  }
  const f = fixture()
  const service = await f.open()
  f.id = '9'.repeat(40)
  await service.checkNow()
  assert.equal(f.calls,1)
  assert.equal(service.state.badge,null)
  f.text = JSON.stringify({ ...JSON.parse(f.text),release:{...data,url:'bad'} }) + '\n'
  const corrupt = await f.open()
  assert.equal(corrupt.state.ready,false)
  await corrupt.checkNow()
  assert.equal(f.calls,1)
})

test('a source switch while awaiting GitHub discards the response', async () => {
  const deferred = Promise.withResolvers()
  const f = fixture({ response: deferred.promise })
  const inFlight = f.open()
  await turn()
  assert.equal(f.calls, 1)
  f.id = '9'.repeat(40)
  deferred.resolve(release())
  const service = await inFlight
  assert.equal(service.state.ready, false)
  assert.equal(service.state.succeeded, null)
  assert.equal(JSON.parse(f.text).release, null)
  assert.match(service.state.message, /source changed/)
})

test('an upgraded console hides incompatible stored offers while still rejecting older releases', async () => {
  const f = fixture()
  await f.open()
  const after = await f.open({ version:'4.0.0', build:101 })
  assert.equal(after.state.badge, null)
  assert.match(after.state.message, /no longer valid/)
  f.response = release({ version:'4.0.1', published:issued - 1, build:105, commit:'5'.repeat(40) })
  await after.checkNow()
  assert.match(after.state.message, /verify/)
  assert.equal(after.state.badge, null)
  f.response = release({ version:'4.0.1', build:105, commit:'5'.repeat(40) })
  await after.checkNow()
  assert.equal(after.state.badge, '4.0.1')
})

test('a failed check never certifies an old success as current', async () => {
  const f = fixture({ response: release(installed) })
  const service = await f.open()
  const succeeded = f.time
  f.time += day
  f.response = null
  await service.checkNow()
  assert.equal(service.state.succeeded, succeeded)
  assert.match(service.state.message, /verify/)
  f.online = false
  const offline = await f.open()
  assert.match(offline.state.message, /Offline/)
  assert.equal(offline.state.succeeded, succeeded)
})

test('a retry after a failed check keeps an old offer hidden until verification finishes', async () => {
  const f = fixture()
  const service = await f.open()
  assert.equal(service.state.badge, data.version)
  f.response = null
  await service.checkNow()
  assert.equal(service.state.badge, null)
  const pending = Promise.withResolvers()
  f.response = pending.promise
  const recheck = service.checkNow()
  await turn()
  assert.ok(service.state.busy)
  assert.equal(service.state.badge, null)
  pending.resolve(release())
  await recheck
  assert.equal(service.state.badge, data.version)
})

test('invalid or duplicated fields cannot enable checks or report a successful check', async () => {
  const f = fixture()
  await f.open()
  const saved = f.text
  for (const edits of [{ automatic:1 }, { attempted:null }, { release:null }, { dismissed:data.build + 1 },
    { failures:1,retry:0 }, { succeeded:issued - 1 }, { format:3 }, { location:'https://example.invalid/' }]) {
    f.text = JSON.stringify({ ...JSON.parse(saved), ...edits }) + '\n'
    const service = await f.open()
    assert.equal(service.state.writable, false)
    assert.equal(service.state.succeeded, null)
    assert.equal(f.calls, 1)
  }
  f.text = saved.replace('{', '{"automatic":true,')
  const service = await f.open()
  assert.equal(service.state.ready, false)
  assert.equal(f.calls, 1)
})

test('launch is idempotent and closing during local inspection cancels pending work', async () => {
  const f = fixture()
  await (await f.open()).automatic(true)
  f.time += day
  const deferred = Promise.withResolvers()
  let signal
  const launch = f.open({ identify: pending => { signal = pending; return deferred.promise } })
  await f.service.start()
  f.service.close()
  assert.equal(signal.aborted, true)
  deferred.resolve(installed.commit)
  await launch
  assert.equal(f.calls, 1)
})
