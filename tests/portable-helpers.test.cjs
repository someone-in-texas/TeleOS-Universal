'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { scratch } = require('../tools/scratch.cjs')
const { validate, host } = require('../tools/targets.cjs')
const { previewServices } = require('../src/host/native-helper.cjs')
const { header } = require('./system-fixture.cjs')

const hash = value => createHash('sha256').update(value).digest('hex')

// Inert CPU headers only. Staging an explicitly requested helper must
// never run it or accept a filename from the launcher.
function fixture(target, kinds = ['channel', 'power'], change) {
  const files = new Map(), services = {}
  for (const kind of kinds) {
    const prefix = 'host/' + kind + '/'
    const name = 'teleos-' + kind + (target.platform === 'win32' ? '.exe' : '')
    const bytes = header(target)
    const info = { binary: hash(bytes), format: 1, source: hash(kind), target: target.id }
    change?.(info, bytes)
    const encoded = Buffer.from(JSON.stringify(info, null, 2) + '\n')
    files.set(prefix + 'helper.json', encoded)
    files.set(prefix + name, bytes)
    services[kind] = hash(encoded)
  }
  const build = kinds.length ? { services } : {}
  return { files, build, verify: (...args) => previewServices(build, files, target, args) }
}

test('UPD-08 HOST-07 primary desktops use the verified channel service by default and keep other helpers optional', () => {
  for (const target of validate()) {
    const { verify } = fixture(target)
    const automatic = target.support === 'primary' ? ['channel'] : []
    assert.deepEqual(Object.keys(verify()), automatic)
    assert.deepEqual(Object.keys(verify('--gamepads')), automatic)
    assert.deepEqual(fixture(target, []).verify(), {})
    const boot = fixture(target)
    const guest = argv => previewServices(boot.build, boot.files, target, argv, { TELEOS_BOOT_SESSION: '1' })
    assert.deepEqual(guest([]), {})
    assert.deepEqual(Object.keys(guest(['--managed-installs'])), ['channel'])
    assert.deepEqual(verify('--mark-unread', 'example.bench'), {})
    assert.deepEqual(Object.keys(verify('--smoke')), ['channel'])
    assert.deepEqual(Object.keys(verify('--battery')), [...automatic, 'power'])
    assert.deepEqual(Object.keys(verify('--managed-installs')), ['channel'])
    assert.deepEqual(Object.keys(verify('--managed-installs', '--battery', '--gamepads')), ['channel', 'power'])
    assert.deepEqual(fixture(target, ['power']).verify('--smoke'), {})
    for (const flag of ['--battery', '--managed-installs']) {
      for (const args of [[flag, '--smoke'], [flag, '--mark-unread', 'example.bench'],
        [flag, flag], [flag.toUpperCase()], [flag + '='], [flag + '=/path']]) {
        assert.throws(() => verify(...args))
      }
      assert.throws(() => fixture(target, []).verify(flag))
    }
  }
})

test('BUILD-03 unselected, changed and incompatible desktop helpers block even an ordinary launch', () => {
  for (const target of validate()) {
    for (const kind of ['channel', 'power']) {
      const f = fixture(target, [kind])
      const other = validate().find(t => t.platform === target.platform && t.arch !== target.arch)
      for (const edit of [info => { info.binary = hash('other') }, info => { info.target = other.id },
        info => { info.source = '../path' }, info => { info.format = true }, info => { info.extra = 1 },
        (info, bytes) => { header(other).copy(bytes); info.binary = hash(bytes) }]) {
        assert.throws(() => fixture(target, [kind], edit).verify())
      }
      for (const services of [null, [], {}, { bluetooth: hash('x') }, { [kind]: hash('other') }]) {
        assert.throws(() => previewServices({ services }, f.files, target, []))
      }
      assert.throws(() => previewServices({}, f.files, target, []))
      f.files.set('host/unknown', Buffer.from('unlisted'))
      assert.throws(f.verify)
      f.files.delete('host/unknown')
      f.files.delete('host/' + kind + '/helper.json')
      assert.throws(f.verify)
    }
  }
})

test('BUILD-01 stage only the verified service bytes and check them again before use', t => {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'Desktop helpers-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const target = host()
  const { verify } = fixture(target)
  const active = verify('--managed-installs', '--battery')
  assert.deepEqual(fs.readdirSync(root), [])
  for (const [kind, prepare] of Object.entries(active)) {
    const resolve = prepare(root)
    const file = path.join(root, 'teleos-' + kind + (target.platform === 'win32' ? '.exe' : ''))
    assert.equal(resolve(), file)
    assert.deepEqual(fs.readFileSync(file), header(target))
    assert.throws(() => prepare(root))
    fs.chmodSync(file, 0o600)
    fs.writeFileSync(file, 'changed')
    assert.throws(resolve)
  }
})
