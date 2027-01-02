'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { verifyChannels } = require('../src/host/channels.cjs')
const { nativeHelper } = require('../src/host/native-helper.cjs')
const { reader } = require('../src/host/channel-reader.cjs')
const { host } = require('../tools/targets.cjs')
const { header } = require('./system-fixture.cjs')
const { scratch } = require('../tools/scratch.cjs')

const hash = data => createHash('sha256').update(data).digest('hex')

// Exercise the anonymous pipe on every host. check-channels.cjs also
// runs the compiled reader against real NTFS named streams on Windows.
function pipe(t, script) {
  const folder = fs.mkdtempSync(path.join(scratch().temp, 'read-channel-'))
  fs.writeFileSync(path.join(folder, 'read-stream'), script, { flag: 'wx' })
  const session = reader(process.execPath, folder)
  t.after(() => {
    try { session.close() } finally {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
  return session
}

test('UPD-08 one reader receives fresh UTF-16 paths in order and handles partial replies', t => {
  const inputs = ['C:\\one 🎮', 'C:\\two', 'C:\\three', 'C:\\four', 'C:\\five', 'C:\\six']
  const session = pipe(t, `
    const expected = ${JSON.stringify(inputs)}
    let data = Buffer.alloc(0)
    let calls = 0
    process.stdin.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      let offset = 1
      if (data[0] !== expected.length) process.exit(2)
      for (const folder of expected) {
        if (data.length < offset + 2) return
        const size = data.readUInt16LE(offset)
        offset += 2
        if (size !== folder.length) process.exit(3)
        if (data.length < offset + 2 * size) return
        if (folder !== data.toString('utf16le', offset, offset + 2 * size)) process.exit(4)
        offset += 2 * size
      }
      if (offset !== data.length) process.exit(5)
      data = Buffer.alloc(0)
      process.stdout.write(calls++ ? 'R' : 'D')
      setImmediate(() => process.stdout.write('P?RPD'))
    })
  `)
  for (const invalid of [[], [...inputs, inputs[0]], ['C:\\a\0b'], ['x'.repeat(4001)], [null]]) {
    assert.throws(() => session.read(invalid))
  }
  assert.equal(session.read(inputs), 'DP?RPD')
  assert.equal(session.read(inputs), 'RP?RPD')
  session.close()
  assert.throws(() => session.read(inputs))
})

test('UPD-08 a bad, excessive or incomplete marker reply never becomes a direct channel', t => {
  for (const script of ["process.stdout.write('X')", "process.stdout.write('DD')", 'process.exit(0)']) {
    const session = pipe(t, "process.stdin.once('data', () => { " + script + " })")
    assert.throws(() => session.read(['C:\\test']))
    assert.throws(() => session.read(['C:\\test']))
  }
})

function fixture(t, patch = {}, bytes = header(host())) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'channel-build-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const declaration = 'example source'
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

test('UPD-08 the marker helper needs an exact build with matching host, CPU and source', t => {
  const { root, id, bytes } = fixture(t)
  assert.deepEqual(verifyChannels(root, id), bytes)
  const other = fixture(t, {}, header({ ...host(), arch: host().arch === 'x64' ? 'arm64' : 'x64' }))
  assert.throws(() => verifyChannels(other.root, other.id))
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
