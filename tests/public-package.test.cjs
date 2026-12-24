'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { inspectPackage, receivePackage } = require('../src/updates/public-package.cjs')
const { source } = require('./public-package.cjs')
const { item, change } = require('./preview-source.cjs')
const { game, pin } = require('./public-gallery.cjs')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

test('SHOP-12 the first review binds a complete tree before any game file is requested', async () => {
  const api = source()
  const plan = await inspectPackage(item, api)
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.release))
  assert.equal(plan.count, 4)
  assert.equal(plan.size, api.bytes.length + 20)
  assert.equal(plan.release.digest, hash(api.bytes))
  assert.deepEqual(api.reads, ['Game/cartridge.xml'])
  assert.deepEqual(api.transfers, [])
  await assert.rejects(receivePackage(item, structuredClone(plan), api))
  const received = await receivePackage(item, plan, api)
  assert.equal(api.requests.length, 2)
  assert.deepEqual(api.transfers, ['Game/NOTICE', 'Game/View/style.css', 'Game/index.html'])
  assert.deepEqual([...received.files.keys()], ['cartridge.xml', 'NOTICE', 'View/style.css', 'index.html'])
  for (const [name, bytes] of received.files) assert.equal(received.hashes[name], hash(bytes))
})

test('SHOP-12 no side files, game payload or checkout in a controller download', async () => {
  const api = source({ controller: true })
  api.files.set('Game/installer.exe', Buffer.from('Never'))
  const plan = await inspectPackage(api.spec, api)
  assert.equal(plan.count, 1)
  assert.equal(plan.size, api.bytes.length)
  assert.equal(plan.release.payload, hash(api.bytes))
  const received = await receivePackage(api.spec, plan, api)
  assert.deepEqual([...received.files.keys()], ['Controller.xml'])
  assert.deepEqual(api.transfers, [])
  assert.deepEqual(api.reads, ['Game/Controller.xml', 'Game/Controller.xml'])
})

test('SHOP-12 changed installation plans, branch substitutions, identity and access stop before game transfer', async () => {
  const api = source()
  const plan = await inspectPackage(item, api)
  for (const settings of [{ manifest: game('1.1') }, { revision: { branch: 'next' } }, { revision: { owner: '456' } },
    { manifest: change(game(), 'type="web"', 'type="web" network="https"') },
    { manifest: game('1', 'example.one', '<minimumTeleOSVersion>99</minimumTeleOSVersion>') }]) {
    const next = source(settings)
    await assert.rejects(receivePackage(item, plan, next))
    assert.equal(next.transfers.length, 0)
  }
  await assert.rejects(receivePackage({ ...item, access: {} }, plan, api))
  await assert.rejects(receivePackage(item, plan, { ...api, active: () => false }))
  api.files.set('Game/View/style.css', Buffer.from('b{}'))
  await assert.rejects(receivePackage(item, plan, api))
  api.files.set('Game/other.txt', Buffer.from('New'))
  await assert.rejects(receivePackage(item, plan, api))
  assert.equal(api.transfers.length, 0)
})

test('SHOP-12 unsupported paths, missing entries, reserved IDs and transfer budgets fail closed', async () => {
  for (const name of ['cmd.exe', 'run.sh', 'a.desktop', 'CON.txt', 'Project.asar/a.js', 'x?.txt',
    'secret.txt', 'node_modules/src.js', 'test.url', 'test.app/main.js', 'NUL', 'e\u0301.txt']) {
    const next = source()
    next.files.set('Game/' + name, Buffer.from('Test'))
    await assert.rejects(inspectPackage(item, next), name)
  }
  const missing = source()
  missing.files.delete('Game/index.html')
  await assert.rejects(inspectPackage(item, missing))
  for (const expectedID of ['example.bench', 'teleos.test', 'local.orbit-arcade.relay']) {
    await assert.rejects(inspectPackage({ ...item, expectedID }, source({ manifest: game('1', expectedID) })))
  }
  const many = source()
  for (let i = 0; i < 253; i++) many.files.set('Game/' + i + '.txt', Buffer.from('x'))
  await assert.rejects(inspectPackage(item, many))
  const big = source()
  const bytes = Buffer.alloc(12 * 1024 ** 2)
  for (let i = 0; i < 4; i++) big.files.set('Game/' + i + '.txt', bytes)
  await assert.rejects(inspectPackage(item, big))
})

test('SHOP-12 late edits, cancellation, invalid images and release drift cannot produce an export', async () => {
  const plan = await inspectPackage(item, source())
  const altered = source({ transfer({ name, files }) { files.set(name, Buffer.from('Edit')) } })
  await assert.rejects(receivePackage(item, plan, altered))
  const stopped = source({ transfer({ controller }) { controller.abort() } })
  await assert.rejects(receivePackage(item, plan, stopped), { name: 'AbortError' })
  assert.equal(stopped.transfers.length, 1)
  const bad = source({ manifest: game('1', 'example.one', '<icon src="View/style.css"/>') })
  const badPlan = await inspectPackage(item, bad)
  await assert.rejects(receivePackage(item, badPlan, bad))
  const release = { manifest: game('1', 'example.one', '<updatePolicy>release</updatePolicy>'),
    tag: { name: 'v1', commit: pin } }
  const initial = await inspectPackage(item, source(release))
  assert.ok(Object.isFrozen(initial.release.tag))
  const moved = source({ ...release, recheck() { throw new Error('Moved') } })
  await assert.rejects(receivePackage(item, initial, moved), /Moved/)
})

test('SHOP-12 only an original received snapshot can be claimed for staging once', async () => {
  const { claimExport } = require('../src/updates/public-package.cjs')
  const api = source()
  const result = await receivePackage(item, await inspectPackage(item, api), api)
  assert.throws(() => claimExport({ ...result }))
  assert.throws(() => { result.hashes['NOTICE'] = '0'.repeat(64) })
  assert.equal(claimExport(result), result)
  assert.throws(() => claimExport(result))
})

test('SHOP-12 only a caller reviewing the network declaration can transfer a pinned HTTPS game', async () => {
  const api = source({ manifest: change(game(), 'type="web"', 'type="web" network="https"') })
  await assert.rejects(inspectPackage(item, api), /network/)
  const options = { ...api, reviewNetwork: true }
  const plan = await inspectPackage(item, options)
  assert.equal(plan.release.network, 'https')
  await assert.rejects(receivePackage(item, plan, api), /network/)
  const replaced = source()
  await assert.rejects(receivePackage(item, plan, { ...replaced, reviewNetwork: true }))
  assert.deepEqual(replaced.transfers, [])
  assert.deepEqual(api.transfers, [])
  const result = await receivePackage(item, plan, options)
  assert.equal(result.plan, plan)
  assert.deepEqual(result.files.get('cartridge.xml'), api.bytes)
})
