'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const { trial } = require('./installer.cjs')
const { systemInstaller } = require('../src/updates/system-install.cjs')
const { verifyImage } = require('../src/updates/system-image.cjs')

// The owner is a different, real Node process. It exits with no cleanup.
// Only the public test key, signature and record cross the private pipe.
async function interrupt({ base, make, trust }, point, live) {
  const { signed } = make(2)
  const env = { TMPDIR: base, TEMP: base, TMP: base, HOME: base, USERPROFILE: base }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
  const child = fork(path.join(__dirname, 'interrupted-installer.cjs'), [], {
    cwd: base, env, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  })
  const exit = once(child, 'exit')
  const ready = once(child, 'message')
  try {
    await once(child, 'spawn')
    child.send({ point, key: trust.key.export({ format: 'der', type: 'spki' }).toString('base64'),
      bytes: signed.bytes.toString('base64'), signature: signed.signature.toString('base64'), url: signed.trust.url })
    const [answer] = await Promise.race([ready, exit])
    assert.deepEqual(answer, { point, pid: child.pid })
    live?.()
  } finally {
    if (child.connected) child.disconnect()
    assert.deepEqual(await exit, [73, null])
  }
}

test('UPD-12 recover the last committed selection on either side of installer interruption', async t => {
  for (const point of ['staged', 'selected']) {
    const example = trial(t)
    const { start, root, library, service, options, current, commands, update, end } = example
    const first = await start()
    const request = { root, library }
    await interrupt(example, point, () => {
      assert.equal(current().pending, true)
      assert.throws(() => service.reviewRecovery(request))
    })
    const committed = point === 'selected'
    const fresh = systemInstaller(options)
    assert.throws(() => fresh.review(update(3)))
    const plan = fresh.reviewRecovery(request)
    assert.equal(plan.committed, committed)
    assert.equal(plan.selected.release.build, committed ? 2 : 1)
    assert.equal(plan.other.release.build, committed ? 1 : 2)
    assert.deepEqual(committed ? plan.other : plan.selected, first)
    await assert.rejects(fresh.install(plan, assert.fail))
    await assert.rejects(service.keepCurrent(plan, assert.fail))
    await assert.rejects(fresh.keepCurrent({ ...plan }, assert.fail))
    const result = await fresh.keepCurrent(plan, shown => {
      assert.equal(shown, plan)
      return 'KEEP CURRENT'
    })
    assert.deepEqual(result, { status: 'kept', image: plan.selected })
    assert.deepEqual(current().selected, plan.selected)
    assert.equal(current().pending, false)
    assert.equal(commands.includes('launch'), false)
    assert.equal(commands.includes('extract'), false)
    for (const image of [plan.selected, plan.other]) assert.deepEqual(verifyImage(image.release, image.folder), image)
    const note = path.join((committed ? plan.selected : plan.other).folder, '..', 'kept.json')
    assert.equal(JSON.parse(fs.readFileSync(note)).selected, plan.selected.release.identity)
    assert.throws(() => fresh.reviewRecovery(request))
    await assert.rejects(fresh.keepCurrent(plan, assert.fail))
    const next = fresh.review(update(3))
    assert.equal(next.previous.release.build, plan.selected.release.build)
    assert.equal((await fresh.install(next, () => 'INSTALL')).status, 'selected')
    end()
    assert.equal(current().selected.release.build, 3)
  }
})

test('UPD-12 no recovery for a missing selection, an empty image or a legacy reservation', async t => {
  for (const point of ['empty', 'initial', 'legacy']) {
    const example = trial(t)
    const { start, root, library, service, current } = example
    if (point !== 'initial') await start()
    await interrupt(example, point)
    const file = path.join(root, 'pending')
    if (point === 'initial') assert.equal(current().selected, undefined)
    if (point === 'legacy') {
      const { id } = JSON.parse(fs.readFileSync(file))
      fs.writeFileSync(file, JSON.stringify(id) + '\n')
    }
    const bytes = fs.readFileSync(file)
    assert.equal(current().pending, true)
    assert.throws(() => service.reviewRecovery({ root, library }))
    assert.deepEqual(fs.readFileSync(file), bytes)
  }
})

test('UPD-12 keep only a reviewed selection with explicit confirmation once', async t => {
  const example = trial(t)
  const { start, root, library, service, current, options } = example
  await start()
  await interrupt(example, 'staged')
  const request = { root, library }
  const file = path.join(root, 'pending')
  const original = fs.readFileSync(file)
  for (const answer of [undefined, false, true, 'INSTALL', 'keep current', 'KEEP CURRENT ']) {
    const plan = service.reviewRecovery(request)
    assert.deepEqual(await service.keepCurrent(plan, () => answer), { status: 'canceled' })
    await assert.rejects(service.keepCurrent(plan, assert.fail))
    assert.deepEqual(fs.readFileSync(file), original)
  }
  const one = service.reviewRecovery(request)
  const next = systemInstaller(options)
  const two = next.reviewRecovery(request)
  await assert.rejects(service.keepCurrent(one, async () => {
    assert.equal((await next.keepCurrent(two, () => 'KEEP CURRENT')).status, 'kept')
    return 'KEEP CURRENT'
  }))
  assert.equal(current().pending, false)
  assert.equal(current().selected.release.build, 1)
})

test('UPD-12 changed images, policy, operator files or library state stop recovery at confirmation', async t => {
  for (const scenario of ['busy', 'lock', 'selected image', 'other image', 'replaced record', 'owner', 'policy', 'existing note']) {
    const example = trial(t)
    const { start, state, service, root, library, lock } = example
    await start()
    await interrupt(example, 'selected')
    const file = path.join(root, 'pending')
    const plan = service.reviewRecovery({ root, library })
    const note = path.join(plan.selected.folder, '..', 'kept.json')
    await assert.rejects(service.keepCurrent(plan, () => {
      switch (scenario) {
        case 'busy': state.idle = false; break
        case 'lock': fs.writeFileSync(lock, 'in use', { flag: 'wx' }); break
        case 'selected image': fs.appendFileSync(plan.selected.binary, 'edit'); break
        case 'other image': fs.appendFileSync(plan.other.binary, 'edit'); break
        case 'replaced record':
          fs.renameSync(file, file + '.original')
          fs.copyFileSync(file + '.original', file)
          break
        case 'owner': fs.appendFileSync(path.join(root, 'owner'), 'edit'); break
        case 'policy': state.native = () => false; break
        case 'existing note': fs.writeFileSync(note, 'previous', { flag: 'wx' }); break
      }
      return 'KEEP CURRENT'
    }))
    assert.equal(fs.existsSync(file), true)
    assert.equal(fs.readdirSync(path.join(root, 'selections')).length, 2)
    assert.ok(fs.existsSync(plan.selected.binary) && fs.existsSync(plan.other.binary))
    if (scenario === 'existing note') assert.equal(fs.readFileSync(note, 'utf8'), 'previous')
    else assert.equal(fs.existsSync(note), false)
  }
})
