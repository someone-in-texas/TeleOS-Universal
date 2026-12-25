'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { validate, host } = require('../tools/targets.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { header } = require('./system-fixture.cjs')
const { electron } = require('../targets.json')

const hash = data => createHash('sha256').update(data).digest('hex')
const pretty = data => Buffer.from(JSON.stringify(data, null, 2) + '\n')

// Load the real verifier with a disposable lock and inert header fixtures.
// No download, device build, hardware access or program execution.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp, 'Pads preview-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const resources = path.join(root, 'resources')
  const app = path.join(resources, 'app')
  const files = {}
  const put = (key, bytes) => {
    const name = path.join(resources, key)
    fs.mkdirSync(path.dirname(name), { recursive: true })
    fs.writeFileSync(name, bytes)
    files[key] = hash(bytes)
  }
  for (const name of ['src/host/portable.cjs', 'src/host/native-helper.cjs',
    'src/packages/files.cjs', 'tools/pads.cjs', 'tools/targets.cjs',
    'package.json', 'package-lock.json', 'targets.json']) {
    put('app/' + name, fs.readFileSync(path.join(__dirname, '..', name)))
  }
  const notice = Buffer.from('Test license')
  const lock = pretty({ version: '1.2.3', licenseSha256: hash(notice) })
  put('app/reference/sdl.json', lock)
  put('app/src/main.cjs', 'inert')
  put('resources/manifest.json', '{}')
  put('host/pads/LICENSE.txt', notice)
  const { verifyPreview } = require(path.join(app, 'src/host/portable.cjs'))
  const inputs = ['reference/sdl.json', 'tools/pads.py', 'tools/archives.py', 'native/pads/CMakeLists.txt',
    'native/pads/main.c', 'native/pads/reports.c', 'native/pads/report_filter.c', 'native/pads/report_filter.h',
    'native/pads/identities.c'].sort()
  const sources = Object.fromEntries(inputs.map(name => [name, hash(name === 'reference/sdl.json' ? lock : name)]))
  return function configure(target, mode, changes = {}) {
    for (const name of ['teleos-pad.exe', 'teleos-pad']) {
      delete files['host/pads/' + name]
      fs.rmSync(path.join(resources, 'host/pads', name), { force: true })
    }
    const name = target.platform === 'win32' ? 'teleos-pad.exe' : 'teleos-pad'
    const bytes = header(changes.machine || target)
    const info = { binary: hash(bytes), format: 1, license: hash(notice), mode, sdl: '1.2.3', sources, target: target.id }
    changes.edit?.(info)
    const encoded = pretty(info)
    put('host/pads/' + name, bytes)
    put('host/pads/helper.json', encoded)
    const controller = { mode, id: hash(encoded), ...changes.controller }
    const raw = pretty({ format: 1, target, electron, files, controller })
    fs.writeFileSync(path.join(resources, 'build.json'), raw)
    fs.writeFileSync(path.join(resources, 'teleos.sha256'), hash(raw) + '\n')
    const binary = path.join(root, { linux: 'TeleOS-Universal', win32: 'TeleOS-Universal.exe',
      darwin: 'Electron.app/Contents/MacOS/Electron' }[target.platform])
    const stage = path.join(root, 'scratch')
    fs.mkdirSync(stage, { recursive: true })
    return { stage, name, bytes, file: path.join(resources, 'host/pads', name),
      verify: (...args) => verifyPreview(app, target, binary, args).prepareControllers }
  }
}

test('PAD-01 portable controllers use one mode and no external paths on all targets', t => {
  const configure = fixture(t)
  for (const target of validate()) {
    for (const mode of ['virtual', 'devices']) {
      const { verify, stage, name, bytes, file } = configure(target, mode)
      assert.equal(verify(), undefined)
      assert.equal(verify('--mark-unread', 'example.bench'), undefined)
      assert.equal(verify('--screen-reader'), undefined)
      for (const args of [['--gamepads', '--smoke'], ['--gamepads', '--gamepads'], ['--GAMEPADS'],
        ['--gamepads=/path'], ['--gamepads', '--mark-unread', 'example.bench'], ['--virtual-controllers'],
        ['--controllers=' + hash(bytes)], ['--switch-input'], ['--usb-profile=x']]) {
        assert.throws(() => verify(...args))
      }
      const enabled = verify(mode === 'virtual' ? '--smoke' : '--gamepads')
      assert.equal(typeof enabled, 'function')
      if (mode === 'virtual') assert.throws(() => verify('--gamepads'))
      else assert.equal(verify('--smoke'), undefined)
      assert.deepEqual(fs.readdirSync(stage), [])
      fs.appendFileSync(file, 'changed')
      assert.throws(() => verify())
      if (target.id !== host().id) assert.throws(() => enabled(stage))
      else {
        const config = enabled(stage)
        assert.deepEqual(config, { binary: path.join(stage, name), mode, version: '1.2.3' })
        assert.deepEqual(fs.readFileSync(config.binary), bytes)
        assert.throws(() => enabled(stage))
        fs.unlinkSync(config.binary)
      }
    }
  }
})

test('PAD-01 reject mixed controller payloads even when the inventory was regenerated', t => {
  const configure = fixture(t)
  const target = host()
  const machine = validate().find(other => other.platform === target.platform && other.arch !== target.arch)
  for (const change of [{ machine }, { controller: { mode: 'devices' } }, { controller: { id: '0'.repeat(64) } },
    { controller: { path: 'unapproved' } }, ...[
      info => { info.mode = 'devices' }, info => { info.target = machine.id },
      info => { info.binary = '0'.repeat(64) }, info => { info.sdl = '1.2.4' },
      info => { delete info.sources['native/pads/main.c'] },
      info => { info.sources['reference/sdl.json'] = hash('altered') },
      info => { info.sources['tools/pads.py'] = 'partial' },
      info => { info.license = hash('unreviewed') }
    ].map(edit => ({ edit }))]) {
    const { verify } = configure(target, 'virtual', change)
    assert.throws(() => verify())
    assert.throws(() => verify('--smoke'))
  }
})
