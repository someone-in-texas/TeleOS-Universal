'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { runInNewContext } = require('node:vm')
const { setImmediate: turn } = require('node:timers/promises')
const { scratch } = require('../tools/scratch.cjs')
const { declaration, saveContract } = require('../src/packages/cartridge.cjs')
const { GameSession } = require('../src/runtime/session.cjs')
const { SaveProfile } = require('../src/saves/store.cjs')
const { verifyCheckpoint } = require('../src/checks/saves.cjs')
const bridgeSource = require('../vendor/contract/saves/v1/SaveBridge.js').toString()

const fixtures = path.resolve(__dirname, '../vendor/contract/saves/v1/fixtures')
const pilot = n => JSON.parse(fs.readFileSync(path.join(fixtures, 'ivy-0' + n + '.json'))).entries[0].payload
const validator = fs.readFileSync(path.join(fixtures, 'pilot-v1.json'))

// Use the real host, IPC checks, save bridge, validator and SQLite catalog.
// Stand in for the document and hold a renderer reply at the IPC boundary.
function library(t, name = 'destination') {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'checkpoints-'))
  const source = declaration(fs.readFileSync(path.join(__dirname, 'fixtures/source-moves', name + '.xml')))
  const cartridge = { metadata: source.metadata, saves: saveContract(source, validator) }
  const entry = 'teleos://example.test/index.html'
  cartridge.access = { entry, document: url => url === entry }
  const profiles = []
  t.after(() => {
    for (const profile of profiles) profile.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  return async function open() {
    const progress = new SaveProfile(root)
    profiles.push(progress)
    const saves = progress.launch(cartridge, 'bundle')
    const snapshot = () => progress.open().run({ op: 'snapshot', id: source.id })
    const mainFrame = { url: entry }
    const trace = []
    let gate
    const bridge = {
      suspend() { bridge.suspended = true },
      resume() { bridge.suspended = false },
      beginSaves() {},
      close() {}
    }
    const contents = Object.assign(new EventEmitter(), {
      ipc: Object.assign(new EventEmitter(), { handle(key, fn) { this[key] = fn } }),
      isDestroyed: () => false, getURL: () => mainFrame.url, mainFrame,
      setAudioMuted() {}, stop() {}, close() {},
      async executeJavaScript(script) {
        const reply = runInNewContext(script, {
          window: { __teleos: bridge }, TeleOS: { saves: bridge.api, suspended: bridge.suspended },
          localStorage: { getItem: () => null }, Circuit: { slotKey: () => 'test' }
        })
        if (gate && script.includes('saveCheckpoint')) {
          trace.push('callback')
          await gate.promise
        }
        return structuredClone(reply)
      }
    })
    const game = new GameSession(contents, cartridge, { saves, saveWarning: () => trace.push('warning') })
    game.saves.start()
    game.ready = true
    const event = { sender: contents, senderFrame: mainFrame }
    const post = text => contents.ipc['game:progress'](event, text)
    const saveBridge = runInNewContext('(' + bridgeSource + ')', { localStorage: { getItem: () => null } })
    const { api, checkpoint } = saveBridge({ id: source.id, saves: game.saves.options }, post, () => game.suspended)
    Object.assign(bridge, { api, saveCheckpoint: checkpoint })
    const read = async () => structuredClone(await api.read(1))
    const write = async payload => api.write({ slot: 1, token: (await read()).token, payload, label: payload.name })
    const prepare = async (payload, changes = {}) => {
      const { token } = await read()
      api.setCheckpointProvider(() => ({ slot: 1, token, label: payload.name, payload, ...changes }))
    }
    const close = async () => {
      await game.close()
      progress.close()
    }
    const stages = []
    return { game, api, read, write, prepare, snapshot, close, trace, stages,
      verify: (suspend = () => game.suspend()) =>
        verifyCheckpoint({ progress, smoke: true }, game, suspend, step => stages.push(step)),
      hold: () => (gate = Promise.withResolvers()), release: () => { gate.resolve(); gate = null } }
  }
}

for (const name of ['destination', 'destination-5.1']) {
  test('S08 ' + name + ' · Controllers may appear before the final slot commits', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const open = library(t, name)
    const h = await open()
    await h.write(pilot(1))
    const before = h.snapshot().slots[0].record
    await h.prepare(pilot(2))
    h.hold()
    let paused
    const checking = h.verify(() => { paused = h.game.suspend() })
    const drain = h.game.saves.draining
    assert.equal(h.game.saves.drain(), drain)
    t.mock.timers.tick(1199)
    await turn()
    assert.equal(h.snapshot().slots[0].record.revisionId, before.revisionId)
    assert.deepEqual(h.trace, ['callback'])
    await assert.rejects(h.read(), { code: 'BUSY' })
    h.release()
    await Promise.all([checking, paused])
    assert.deepEqual(h.stages, ['checkpoint', 'saveCompare'])
    const saved = h.snapshot()
    assert.equal(saved.warning, false)
    assert.notEqual(saved.slots[0].record.revisionId, before.revisionId)
    assert.equal(saved.slots[0].record.saveId, before.saveId)
    assert.deepEqual(h.trace, ['callback'])
    await h.game.resume()
    assert.deepEqual((await h.read()).entry.payload, pilot(2))
    await h.prepare(pilot(3))
    await h.game.suspend()
    await h.close()
    const fresh = await open()
    const { entry } = await fresh.read()
    assert.equal(entry.saveId, before.saveId)
    assert.deepEqual(entry.payload, pilot(3))
    assert.equal(fresh.snapshot().warning, false)
    await fresh.close()
  })
}

test('S08 the 1200 ms deadline warns once and a late reply cannot replace confirmed progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const open = library(t)
  const h = await open()
  await h.write(pilot(1))
  const before = h.snapshot().slots[0].record
  await h.prepare(pilot(2))
  h.hold()
  const paused = h.game.suspend()
  const resuming = h.game.resume()
  t.mock.timers.tick(1199)
  await turn()
  assert.ok(h.game.suspended)
  assert.deepEqual(h.trace, ['callback'])
  t.mock.timers.tick(1)
  await Promise.all([paused, resuming])
  assert.deepEqual(h.trace, ['callback', 'warning'])
  assert.equal(h.snapshot().warning, true)
  assert.equal(h.snapshot().slots[0].record.revisionId, before.revisionId)
  assert.deepEqual((await h.read()).entry.payload, pilot(1))
  await h.write(pilot(3))
  const confirmed = h.snapshot()
  assert.equal(confirmed.warning, false)
  h.release()
  await turn()
  assert.deepEqual(h.snapshot(), confirmed)
  assert.deepEqual(h.trace, ['callback', 'warning'])
  h.api.setCheckpointProvider(null)
  await h.close()
  const fresh = await open()
  assert.deepEqual((await fresh.read()).entry.payload, pilot(3))
  await fresh.close()
})

test('S08 a ready but older slot cannot substantiate a suspended flight', async t => {
  const h = await library(t)()
  await h.write(pilot(1))
  await h.prepare(pilot(2))
  const changed = pilot(2)
  changed.credits++
  await assert.rejects(h.verify(async () => {
    await h.game.suspend()
    h.api.setCheckpointProvider(() => ({ slot: 1, label: changed.name, token: 'unused', payload: changed }))
  }), /committed slot differs/)
  assert.deepEqual(h.stages, ['checkpoint', 'saveCompare'])
  await h.close()
})

test('S08 only fixed checkpoint stages survive a desktop failure summary', t => {
  const { progress, lastStage } = require('../src/checks/progress.cjs')
  const log = []
  t.mock.method(console, 'log', line => log.push(line))
  const stage = progress('home')
  for (const name of ['checkpoint', 'saveTimeout', 'saveRejected', 'saveEmpty', 'saveUnconfirmed',
    'saveCompare', 'suspended']) {
    stage(name)
    const line = log.at(-1)
    const summary = lastStage('home', [line, line + ' private', 'Error /private/file'].join('\n'))
    assert.equal(summary, 'Last stage at ' + line.split(' ')[2] + ' was ' + line.split('  ')[1] + '. ')
  }
})

test('S08 smoke diagnostics identify the real timer and restore the original deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = await library(t)()
  await h.write(pilot(1))
  await h.prepare(pilot(2))
  const { deadline } = h.game.saves
  h.hold()
  const checking = assert.rejects(h.verify(), /callback timed out/)
  t.mock.timers.tick(1199)
  await turn()
  assert.deepEqual(h.trace, ['callback'])
  t.mock.timers.tick(1)
  await checking
  assert.deepEqual(h.stages, ['checkpoint', 'saveTimeout'])
  assert.equal(h.game.saves.deadline, deadline)
  assert.deepEqual(h.trace, ['callback', 'warning'])
  h.release()
  await turn()
  await h.close()
})

test('S08 a missing callback and an interrupted check cannot establish a saved flight', async t => {
  const h = await library(t)()
  const { deadline } = h.game.saves
  await assert.rejects(h.verify(() => { throw Error('interrupted') }), /interrupted/)
  assert.equal(h.game.saves.deadline, deadline)
  await h.write(pilot(1))
  h.api.setCheckpointProvider(null)
  await assert.rejects(h.verify(), /no checkpoint payload/)
  assert.deepEqual(h.stages, ['checkpoint', 'checkpoint', 'saveEmpty'])
  assert.equal(h.game.saves.deadline, deadline)
  await h.close()
})

for (const issue of ['stale', 'invalid', 'changed document', 'callback error', 'storage full']) {
  test('S08 rejected ' + issue + ' checkpoint leaves the confirmed slot and warning intact', async t => {
    const open = library(t)
    const h = await open()
    await h.write(pilot(1))
    const before = h.snapshot().slots[0].record
    await h.prepare(pilot(2), issue === 'stale' ? { token: 'different' } :
      issue === 'invalid' ? { payload: { damaged: true } } : {})
    if (issue === 'callback error') h.api.setCheckpointProvider(() => { throw Error('Checkpoint timed out: synthetic private text') })
    if (issue === 'storage full') {
      const { store } = h.game.saves
      const engine = store.engine
      // Fail after SQLite has received the new payload but before COMMIT.
      t.mock.method(store, 'engine', command => {
        const result = engine(command)
        if (command.op === 'checkpoint' && store.touched.size) {
          throw Object.assign(new Error('synthetic'), { code: 'ENOSPC' })
        }
        return result
      })
    }
    h.hold()
    const { deadline } = h.game.saves
    await assert.rejects(h.verify(() => {
      const paused = h.game.suspend()
      if (issue === 'changed document') h.game.contents.mainFrame.url = 'teleos://example.test/other.html'
      h.release()
      return paused
    }), error => {
      assert.match(error.message, /final save was not confirmed/)
      assert.match(error.message, issue === 'callback error' ? /callback rejected/ : /callback returned/)
      assert.doesNotMatch(error.message, /synthetic|timed out|private text/)
      return true
    })
    assert.deepEqual(h.stages, ['checkpoint', issue === 'callback error' ? 'saveRejected' : 'saveUnconfirmed'])
    assert.equal(h.game.saves.deadline, deadline)
    assert.equal(h.trace.filter(item => item === 'warning').length, 1)
    if (issue === 'storage full') assert.equal(h.game.saves.lastFailure, 'QUOTA')
    assert.equal(h.snapshot().warning, true)
    await h.close()
    const fresh = await open()
    assert.equal(fresh.snapshot().warning, true)
    assert.equal(fresh.snapshot().slots[0].record.revisionId, before.revisionId)
    assert.deepEqual((await fresh.read()).entry.payload, pilot(1))
    await fresh.close()
  })
}
