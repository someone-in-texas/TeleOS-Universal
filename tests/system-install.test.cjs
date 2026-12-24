'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const test = require('node:test')
const { targets } = require('../targets.json')
const { trial } = require('./installer.cjs')
const { installHome } = require('./system-fixture.cjs')
const { systemInstaller } = require('../src/updates/system-install.cjs')
const { verifyImage } = require('../src/updates/system-image.cjs')
const { libraryID } = require('../src/console/storage.cjs')

test('BUILD-04 confirm the exact review once before any write or launch', async t => {
  const { root, input, service, commands, initial, options, library } = trial(t)
  const another = systemInstaller(options)
  for (const response of [true, 'install', 'INSTALL ', 'INSTALL\n', null, undefined]) {
    const plan = service.review(input())
    assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.release) && Object.isFrozen(plan.policy))
    assert.deepEqual(plan.release, initial.release)
    assert.equal(plan.archive, initial.archive)
    assert.equal(plan.library, library)
    assert.equal(plan.root, root)
    assert.equal(plan.policy.signer, options.signer)
    await assert.rejects(another.install(plan, assert.fail))
    await assert.rejects(service.install({ ...plan }, assert.fail))
    const result = await service.install(plan, approved => {
      assert.equal(approved, plan)
      return response
    })
    assert.equal(result.status, 'canceled')
    await assert.rejects(service.install(plan, assert.fail))
  }
  assert.deepEqual(commands, [])
  assert.equal(fs.existsSync(root), false)
})

test('BUILD-04 reject untrusted source, target, host tools, occupied library and existing destinations', async t => {
  const { root, input, service, host, options, state, lock, commands } = trial(t)
  const other = targets.find(value => value.id !== options.target)
  assert.throws(() => systemInstaller({ ...options, target: other.id }))
  assert.throws(() => systemInstaller({ ...options, signer: '' }))
  for (const name of Object.keys(host)) assert.throws(() => systemInstaller({ ...options, host: { ...host, [name]: null } }))
  const foreign = installHome(t)
  assert.throws(() => service.review(foreign.input()))
  for (const extra of [{ action: 'replace' }, { action: 'update' }, { url: input().url + '?source=other' },
    { signature: Buffer.alloc(64) }, { bytes: foreign.make(2).signed.bytes }]) {
    assert.throws(() => service.review({ ...input(), ...extra }))
  }
  for (const flag of ['idle', 'available']) {
    state[flag] = 1
    assert.throws(() => service.review(input()))
    state[flag] = true
    await assert.rejects(service.install(service.review(input()), () => {
      state[flag] = false
      return 'INSTALL'
    }))
    state[flag] = true
  }
  fs.writeFileSync(lock, 'previous launch')
  assert.throws(() => service.review(input()))
  assert.equal(fs.readFileSync(lock, 'utf8'), 'previous launch')
  fs.unlinkSync(lock)
  await assert.rejects(service.install(service.review(input()), () => {
    fs.mkdirSync(root)
    return 'INSTALL'
  }))
  assert.deepEqual(fs.readdirSync(root), [])
  assert.deepEqual(commands, [])
})

test('BUILD-04 change of archive during confirmation or extraction prevents launch', async t => {
  for (const phase of ['review', 'extract']) {
    const { root, input, service, state, commands, current } = trial(t)
    function change() {
      const file = input().archive
      const bytes = fs.readFileSync(file)
      fs.renameSync(file, file + '.original')
      fs.writeFileSync(file, bytes)
    }
    if (phase === 'extract') state.afterExtract = change
    await assert.rejects(service.install(service.review(input()), () => {
      if (phase === 'review') change()
      return 'INSTALL'
    }))
    if (phase === 'review') {
      assert.deepEqual(commands, [])
      assert.equal(fs.existsSync(root), false)
    } else {
      assert.deepEqual(commands, ['extract'])
      assert.deepEqual(current(), { selected: undefined, previous: undefined, pending: false })
    }
  }
})

test('BUILD-04 release signature, complete image and independent native policy must all agree', async t => {
  for (const key of ['binary', 'identity', 'verified', 'signer', 'kind', 'target', 'changed', 'absent']) {
    const { state, commands, install } = trial(t)
    state.native = (reply, image) => {
      if (key === 'absent') return false
      if (key !== 'changed') return { ...reply, [key]: 'other' }
      fs.appendFileSync(image.binary, 'changed')
      return reply
    }
    await assert.rejects(install())
    assert.deepEqual(commands, ['extract', 'verify 1'])
  }
})

test('UPD-12 launch the exact signed build with a fresh challenge and retain two functional selections', async t => {
  const { state, start, root, library, end, update, current, service, input, install } = trial(t)
  const initial = await start()
  assert.equal(state.proof.library, libraryID(library))
  const challenge = state.proof.challenge
  assert.equal(current().selected.folder, initial.folder)
  const shortcut = path.join(path.dirname(root), 'Existing shortcut')
  fs.writeFileSync(shortcut, 'unchanged')
  const next = update()
  const plan = service.review(next)
  assert.deepEqual(plan.previous, initial)
  assert.throws(() => service.review({ ...input(), action: 'update' }))
  const result = await install(next)
  assert.equal(result.status, 'selected')
  assert.deepEqual(result.previous, initial)
  assert.equal(state.proof.entry, result.image.entry)
  assert.equal(state.proof.binary, result.image.binary)
  assert.equal(state.proof.identity, result.image.release.identity)
  assert.notEqual(state.proof.challenge, challenge)
  assert.notEqual(initial.folder, result.image.folder)
  const read = current()
  assert.deepEqual(read.selected, result.image)
  assert.equal(read.pending, false)
  assert.equal(read.previous.folder, initial.folder)
  end()
  assert.throws(() => service.review(next))
  await assert.rejects(service.install(plan, assert.fail))
  assert.deepEqual(verifyImage(initial.release, initial.folder), initial)
  assert.equal(fs.readFileSync(shortcut, 'utf8'), 'unchanged')
})

test('UPD-12 preserve a slow live replacement until it signals ready or exits naturally', async t => {
  for (const ready of [false, true]) {
    const { state, start, end, service, update, current, install } = trial(t)
    const original = await start()
    state.result = 'starting'
    const second = update()
    const pending = await install(second)
    assert.equal(pending.status, 'pending')
    assert.equal(state.now, 20000)
    assert.deepEqual(current(), { selected: original, pending: true, previous: undefined })
    assert.throws(() => service.review(second))
    await assert.rejects(service.resume({ ...pending }))
    const later = await service.resume(pending)
    assert.equal(later.status, 'pending')
    await assert.rejects(service.resume(pending))
    if (ready) state.result = 'ready'
    else end()
    const done = await service.resume(later)
    assert.equal(done.status, ready ? 'selected' : 'exited')
    assert.equal(current().selected.release.build, ready ? 2 : 1)
    assert.equal(current().pending, false)
    assert.deepEqual(verifyImage(original.release, original.folder), original)
    if (ready) end()
  }
})

test('UPD-12 an unrelated ready signal, missing monitor or malformed handle cannot select a copy', async t => {
  for (const scenario of ['no launch', 'invalid', 'wrong proof', 'unknown', 'crash']) {
    const { state, start, host, end, update, current, service, install } = trial(t)
    const before = await start()
    if (scenario === 'no launch') host.launch = () => { throw new Error('Launch failed') }
    if (scenario === 'invalid') host.launch = () => ({ pid: process.pid })
    if (scenario === 'wrong proof') state.inspect = (proof, pid) => ({ pid, state: 'ready', proof: { ...proof, library: 'old' } })
    if (scenario === 'unknown') state.inspect = () => { throw new Error('Unavailable') }
    if (scenario === 'crash') state.afterLaunch = end
    const job = install(update())
    if (scenario === 'no launch') await assert.rejects(job, /Could not confirm launch/)
    else {
      const result = await job
      if (scenario === 'invalid') assert.equal(result.status, 'invalid')
      else if (scenario === 'crash') assert.equal(result.status, 'exited')
      else {
        assert.equal(result.status, 'pending')
        end()
        assert.equal((await service.resume(result)).status, 'exited')
      }
    }
    const pending = scenario === 'invalid' || scenario === 'no launch'
    assert.deepEqual(current(), { selected: before, previous: undefined, pending })
  }
})

test('UPD-12 retain the reservation when a launcher loses the monitor after a child takes the library', async t => {
  for (const mode of ['rejected', 'bad monitor', 'no PID', 'bad PID']) {
    const { start, update, host, service, install, end, lock, current } = trial(t)
    const original = await start()
    const launch = host.launch
    host.launch = async (...args) => {
      const child = launch(...args)
      if (mode === 'rejected') throw new Error('Lost contact')
      if (mode === 'bad monitor') return { get pid() { throw new Error('No monitor') } }
      if (mode === 'no PID') return undefined
      return { ...child, pid: 0 }
    }
    const request = update()
    const job = install(request)
    if (mode === 'no PID' || mode === 'bad PID') assert.equal((await job).status, 'invalid')
    else await assert.rejects(job, /Could not confirm launch/)
    const held = { selected: original, previous: undefined, pending: true }
    assert.equal(fs.existsSync(lock), true)
    assert.deepEqual(current(), held)
    assert.throws(() => service.review(request))
    end()
    assert.deepEqual(current(), held)
    assert.throws(() => service.review(request))
  }
})

test('UPD-12 fail before activation if the previous copy changes or cannot be verified again', async t => {
  const { start, update, current, commands, service, state } = trial(t)
  const original = await start()
  const offer = update()
  const first = service.review(offer)
  state.native = (reply, image) => image.release.build === 1 ? false : reply
  await assert.rejects(service.install(first, assert.fail))
  assert.throws(current)
  state.native = undefined
  const next = service.review(offer)
  const bytes = fs.readFileSync(original.binary)
  state.afterExtract = () => fs.appendFileSync(original.binary, 'external edit')
  await assert.rejects(service.install(next, () => 'INSTALL'))
  assert.throws(current)
  assert.equal(commands.includes('launch'), false)
  assert.deepEqual(fs.readFileSync(original.binary), Buffer.concat([bytes, Buffer.from('external edit')]))
  fs.writeFileSync(original.binary, bytes)
  assert.deepEqual(current(), { selected: original, previous: undefined, pending: false })
})

test('UPD-12 an interrupted extraction preserves the old version and allows a fresh review', async t => {
  const { state, start, end, current, install, update } = trial(t)
  const initial = await start()
  const candidate = update()
  state.afterExtract = () => { throw new Error('interrupted') }
  await assert.rejects(install(candidate), /interrupted/)
  assert.deepEqual(current(), { selected: initial, previous: undefined, pending: false })
  state.afterExtract = undefined
  const next = await install(candidate)
  assert.deepEqual(next.previous, initial)
  assert.deepEqual(current().selected, next.image)
  end()
})

test('UPD-12 a verification failure while running freezes promotion even if the file returns', async t => {
  for (const reason of ['changed image', 'other process', 'missing policy', 'lost proof']) {
    const { state, start, end, update, current, service, install, lock } = trial(t)
    const before = await start()
    let restore
    state.afterLaunch = proof => {
      if (reason === 'changed image') {
        const data = fs.readFileSync(proof.binary)
        fs.appendFileSync(proof.binary, 'changed')
        restore = () => fs.writeFileSync(proof.binary, data)
      } else if (reason === 'other process') {
        fs.writeFileSync(lock, '8 ' + proof.challenge)
        restore = () => fs.writeFileSync(lock, state.ownership)
      } else if (reason === 'missing policy') {
        state.available = false
        restore = () => { state.available = true }
      } else {
        let calls = 0
        state.inspect = (proof, pid) => ({ pid, proof, state: calls++ ? 'exited' : 'ready' })
        restore = () => { state.inspect = undefined }
      }
    }
    const stopped = await install(update())
    assert.equal(stopped.status, 'blocked')
    restore()
    const again = await service.resume(stopped)
    assert.equal(again.status, 'blocked')
    assert.deepEqual(current(), { selected: before, previous: undefined, pending: true })
    end()
    assert.equal((await service.resume(again)).status, 'exited')
    assert.deepEqual(current(), { selected: before, previous: undefined, pending: false })
  }
})
