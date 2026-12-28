'use strict'

// Only the frozen synthetic Comet Run pilot is allowed across the job boundary.
// Each target exports to a different slot. Its save and revision IDs must survive.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { declaration, saveContract } = require('../src/packages/cartridge.cjs')
const { SaveProfile, sha } = require('../src/saves/store.cjs')
const { SaveBatch } = require('../src/saves/transfer.cjs')
const { scratch } = require('./scratch.cjs')
const { host } = require('./targets.cjs')
const codec = require('../vendor/contract/saves/v1/SaveCodec.js')(sha)
const sample = require('../src/packages/comet.cjs').unpack(fs.readFileSync(path.resolve(__dirname,'../reference/CometRun.tar'))).files
const game = declaration(sample.get('cartridge.xml'))
const { id } = game
const c = { ...saveContract(game, sample.get('site/' + game.portable.path)), source: 'bundle' }
const seed = fs.readFileSync(path.resolve(__dirname, '../vendor/contract/saves/v1/fixtures/ivy-01.json'))
assert.equal(sha(seed), 'a9a1a0f83bdd96acbc24ef28d1ad6f09ab8ff99b9a8ea6b51d3c7e08def2ed19')
const { entries: [pilot], model } = codec.open(seed.toString())
const slots = Object.freeze({ 'windows-x64': 1, 'windows-arm64': 3, 'linux-x64': 4, 'linux-arm64': 5 })
const targets = Object.keys(slots)

function expected(slot) {
  assert.ok(Number.isInteger(slot) && slot >= 1 && slot <= 6)
  return Buffer.from(codec.pack(id, model, [{ ...pilot, slot }]))
}

function exact(bytes, slot) {
  if (!Buffer.isBuffer(bytes) || !expected(slot).equals(bytes)) throw new Error('Unexpected synthetic transfer')
  return bytes
}

function receive(folder, slot) {
  assert.equal(fs.realpathSync(folder), folder)
  assert.deepEqual(fs.readdirSync(folder), ['pilot.json'])
  const file = path.join(folder, 'pilot.json')
  const source = fs.lstatSync(file)
  assert.ok(source.isFile() && source.nlink === 1 && source.size === seed.length)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const opened = fs.fstatSync(fd)
    assert.ok(opened.isFile() && opened.dev === source.dev && opened.ino === source.ino &&
      opened.size === source.size && opened.nlink === 1)
    const bytes = Buffer.alloc(seed.length + 1)
    assert.equal(fs.readSync(fd, bytes, 0, bytes.length, 0), seed.length)
    return exact(bytes.subarray(0, seed.length), slot)
  } finally { fs.closeSync(fd) }
}

function emit(folder, bytes, slot) {
  exact(bytes, slot)
  assert.equal(fs.realpathSync(path.dirname(folder)), path.dirname(folder))
  fs.mkdirSync(folder, { mode: 0o700 })
  fs.writeFileSync(path.join(folder, 'pilot.json'), bytes, { mode: 0o600, flag: 'wx' })
  receive(folder, slot)
}

// The same trace can be driven locally against the Mac test host. No Mac
// sources, accounts, executables or test output directories enter the matrix.
async function exercise(adapter, source, from, to) {
  exact(source, from)
  const { send } = adapter
  const env = { games: [{ id, title: c.title, version: c.version, c, size: 0, origin: 'Bundled game' }],
    photos: { items: [], skipped: 0 } }
  let view
  const desk = async (action, extra) => {
    view = await send({ op: 'desk', action, env, desktop: true, screen: view?.screen, nonce: view?.effect?.nonce, ...extra })
  }
  const choose = label => {
    const index = view.rows.findIndex(row => row.label.startsWith(label))
    assert.ok(index >= 0, 'Missing expected action ' + label)
    return desk('choose', { index })
  }
  const session = randomUUID()
  await send({ op: 'begin', id, c, session })
  for (const method of ['inventory', 'adopt']) {
    const text = JSON.stringify({ session, request: { method, values: Array(6).fill(null) } })
    const result = await send({ op: 'message', session, text })
    assert.ok(!result.ask && !result.error)
  }
  await send({ op: 'end', session })
  await desk('open', { section: 'import' })
  await choose('Choose save')
  assert.equal(view.effect.type, 'pick')
  await adapter.load(source)
  await desk('picked', { count: 1, indexText: null })
  await choose('Comet Run')
  await choose('Ivy')
  await choose('Add save · File 0' + to)
  await choose('Review changes')
  assert.equal(view.rows[view.focus].label, 'Cancel')
  await choose('Import 1')
  assert.equal(view.effect.type, 'ask')
  await adapter.verify()
  await desk('confirm')
  assert.equal(view.title, 'Import saved')
  await adapter.reopen()
  const snapshot = () => send({ op: 'snapshot', id })
  const before = await snapshot()
  assert.equal(before.slots.filter(s => s.record).length, 1)
  assert.equal(before.slots[to - 1].record.revisionId, pilot.revisionId)
  await desk('open', { section: 'game', id })
  await choose('File 0' + to)
  await choose('Export save')
  await choose('Export…')
  assert.equal(view.effect.type, 'ask')
  await desk('confirm')
  assert.equal(view.effect.type, 'destination')
  await adapter.prepare()
  await desk('publish')
  assert.equal(view.effect.type, 'publish')
  assert.equal(view.effect.count, 1)
  const bytes = exact(await adapter.publish(), to)
  assert.deepEqual(await snapshot(), before)
  return bytes
}

async function transfer(bytes, from, to) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'exchange-'))
  let profile, input, output
  const open = () => { profile = new SaveProfile(root) }
  open()
  try {
    return await exercise({
      send: command => profile.open().run(command),
      load(data) {
        const file = path.join(root, 'trial.teleos-save')
        fs.writeFileSync(file, data, { mode: 0o600, flag: 'wx' })
        input = new SaveBatch(root)
        input.load(file, false)
        profile.open().member = i => input.member(i)
      },
      verify() { input.verifySource() },
      reopen() { profile.close(); open() },
      prepare() {
        output = new SaveBatch(root)
        profile.open().emit = (i, text) => output.append(i, Buffer.from(text))
      },
      publish() { return fs.readFileSync(path.join(root, output.publish(root, null))) }
    }, bytes, from, to)
  } finally {
    input?.close()
    output?.close()
    profile.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function main([mode, target, ...extra]) {
  assert.ok(targets.includes(target) && target === host().id && extra.length === 0)
  const root = scratch().local
  const slot = slots[target]
  if (mode === 'produce') {
    const mac = fs.readFileSync(path.join(__dirname, '../tests/fixtures/mac-ivy-file-06.json'))
    const result = await transfer(mac, 6, slot)
    await transfer(result, slot, slot)
    emit(path.join(root, 'outgoing'), result, slot)
  } else {
    assert.equal(mode, 'consume')
    const incoming = path.join(root, 'incoming')
    assert.equal(fs.realpathSync(incoming), incoming)
    assert.deepEqual(fs.readdirSync(incoming).sort(), targets.map(t => 'pilot-' + t).sort())
    for (const peer of targets) {
      const bytes = receive(path.join(incoming, 'pilot-' + peer), slots[peer])
      const loop = peer === 'windows-x64' && target === 'linux-x64'
      const out = await transfer(bytes, slots[peer], loop ? 6 : slot)
      if (loop) emit(path.join(root, 'return'), out, 6)
    }
  }
  console.log('Verified synthetic transfer', mode, target)
}

if (require.main === module) main(process.argv.slice(2)).catch(() => {
  console.error('Synthetic exchange failed verification.')
  process.exitCode = 1
})
module.exports = { transfer, exercise, exact, slots, expected, seed, emit, receive }
