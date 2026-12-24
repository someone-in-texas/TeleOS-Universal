'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { verifyChannels } = require('../src/host/channels.cjs')
const { nativeHelper } = require('../src/host/native-helper.cjs')
const { host } = require('../tools/targets.cjs')
const { scratch } = require('../tools/scratch.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')
function fixture(t, patch = {}) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'channel-build-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const declaration = 'example source'
  const bytes = Buffer.from('test only')
  const config = { format: 1, target: host().id, source: hash(declaration), binary: hash(bytes), ...patch }
  const data = JSON.stringify(config)
  const id = hash(data)
  const folder = path.join(root, 'out', 'channel-' + id)
  const manifest = path.join(folder, 'helper.json')
  const source = path.join(root, 'native/channels.c')
  const binary = path.join(folder, process.platform === 'win32' ? 'teleos-channel.exe' : 'teleos-channel')
  fs.mkdirSync(folder, { recursive: true })
  fs.mkdirSync(path.dirname(source))
  fs.writeFileSync(source, declaration)
  fs.writeFileSync(binary, bytes)
  fs.writeFileSync(manifest, data)
  return { root, id, folder, manifest, source, binary, bytes }
}

test('UPD-08 the marker helper needs an explicit exact build with matching host and source', t => {
  const { root, id, bytes } = fixture(t)
  assert.deepEqual(verifyChannels(root, id), bytes)
  for (const label of ['', 'wrong', id.toUpperCase(), '../' + id, null, [id], id.slice(0, 32)]) {
    assert.throws(() => verifyChannels(root, label))
  }
  for (const change of [{ target: 'elsewhere' }, { source: hash('other') }, { binary: '' }, { version: 2 }]) {
    const f = fixture(t, change)
    assert.throws(() => verifyChannels(f.root, f.id))
  }
})

test('UPD-08 mixed, edited and linked helper outputs cannot be selected', t => {
  for (const field of ['source', 'binary', 'manifest', 'extra', 'link']) {
    const f = fixture(t)
    if (field === 'extra') fs.writeFileSync(path.join(f.folder, 'unrecognized'), '')
    else if (field === 'link') fs.linkSync(f.binary, path.join(f.root, 'other'))
    else fs.appendFileSync(f[field], '\n')
    assert.throws(() => verifyChannels(f.root, f.id))
  }
})

test('UPD-08 only a known helper and an unchanged exclusive local copy can run', t => {
  for (const name of ['../channel', 'unknown', 'constructor', '__proto__']) assert.throws(() => nativeHelper(name))
  const { root, id, bytes } = fixture(t)
  const temp = path.join(root, 'test')
  fs.mkdirSync(temp)
  const channel = nativeHelper('channel')
  assert.throws(() => nativeHelper('power').verify(root, id))
  const executable = channel.prepare(root, id, temp)
  const file = executable()
  assert.deepEqual(fs.readFileSync(file), bytes)
  assert.throws(() => channel.prepare(root, id, temp))
  fs.chmodSync(file, 0o600)
  fs.appendFileSync(file, 'changed')
  assert.throws(executable)
})
