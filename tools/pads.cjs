'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const lock = require('../reference/sdl.json')
const { host, matchesCPU } = require('./targets.cjs')

const digest = data => createHash('sha256').update(data).digest('hex')
const sources = ['reference/sdl.json', 'tools/pads.py', 'tools/archives.py',
  'native/pads/CMakeLists.txt', 'native/pads/main.c', 'native/pads/reports.c',
  'native/pads/report_filter.c', 'native/pads/report_filter.h', 'native/pads/identities.c']

function direct(file, max) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > max || fs.realpathSync(file) !== file) {
    throw new Error('Expected a direct controller build file')
  }
  return fs.readFileSync(file)
}

// The developer selects a particular build with its full manifest hash.
// Never scan for an executable or accept an external path.
function verify(mode, id, root = path.resolve(__dirname, '..')) {
  if (!['devices', 'virtual'].includes(mode) || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
    throw new Error('Use the full digest returned by tools/pads.py')
  }
  const folder = path.join(root, 'out', 'pads-' + id)
  const name = process.platform === 'win32' ? 'teleos-pad.exe' : 'teleos-pad'
  const bytes = direct(path.join(folder, name), 32 * 1024 * 1024)
  const target = host().id
  assert.deepEqual(fs.readdirSync(folder).sort(), ['LICENSE.txt', 'helper.json', name])
  const manifest = direct(path.join(folder, 'helper.json'), 4096)
  assert.equal(digest(manifest), id, 'Wrong controller build')
  const inputs = Object.fromEntries(sources.map(file => [file, digest(direct(path.join(root, file), 262144))]))
  const notice = digest(direct(path.join(folder, 'LICENSE.txt'), 16384))
  assert.equal(notice, lock.licenseSha256)
  assert.deepEqual(JSON.parse(manifest), {
    format: 1, mode, target, sdl: lock.version, sources: inputs,
    binary: digest(bytes), license: notice
  }, 'Controller build differs. Rebuild on this native system for the selected mode.')
  return { bytes, name, mode, version: lock.version }
}

// A preview can contain one SDL build. Its bytes come only from the
// verified application inventory, never from a command line location.
function previewPads(build, files, target, argv) {
  const flags = argv.filter(arg => /^--gamepads(?:=|$)/i.test(arg))
  const smoke = argv.includes('--smoke')
  const requested = flags.length > 0
  const names = [...files.keys()].filter(key => key.startsWith('host/pads/')).sort()
  if (requested && (smoke || flags.length !== 1 || flags[0] !== '--gamepads' ||
      argv.some(arg => /^--mark-unread(?:=|$)/i.test(arg)))) throw new Error('Use --gamepads during an interactive preview')
  if (!Object.hasOwn(build, 'controller')) {
    if (names.length || requested) throw new Error('This preview does not include a controller build')
    return
  }
  const { mode, id } = build.controller
  assert.deepEqual(build.controller, { mode, id })
  assert.ok(['virtual', 'devices'].includes(mode) && typeof id === 'string' && /^[0-9a-f]{64}$/.test(id))
  const name = target.platform === 'win32' ? 'teleos-pad.exe' : 'teleos-pad'
  const prefix = 'host/pads/'
  assert.deepEqual(names, ['LICENSE.txt', 'helper.json', name].map(file => prefix + file))
  const manifest = files.get(prefix + 'helper.json')
  const bytes = files.get(prefix + name)
  const notice = files.get(prefix + 'LICENSE.txt')
  assert.ok(manifest.length <= 4096 && digest(manifest) === id &&
    bytes.length <= 32 * 1024 ** 2 && matchesCPU(bytes, target) &&
    notice.length <= 16384 && digest(notice) === lock.licenseSha256)
  // The builder checks the full source tree. The preview ships the SDL
  // lock and the digests of the other inputs, without the checkout.
  const inputs = JSON.parse(manifest).sources
  assert.deepEqual(Object.keys(inputs).sort(), [...sources].sort())
  for (const value of Object.values(inputs)) assert.ok(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value))
  assert.equal(inputs['reference/sdl.json'], digest(files.get('app/reference/sdl.json')))
  const sorted = Object.fromEntries(Object.keys(inputs).sort().map(key => [key, inputs[key]]))
  const expected = { binary: digest(bytes), format: 1, license: lock.licenseSha256,
    mode, sdl: lock.version, sources: sorted, target: target.id }
  assert.ok(manifest.equals(Buffer.from(JSON.stringify(expected, null, 2) + '\n')))
  if (requested && mode !== 'devices') throw new Error('This controller build is for virtual tests only')
  if (smoke ? mode !== 'virtual' : !requested) return
  return profile => {
    assert.equal(target.id, host().id)
    return stage({ bytes, name, mode, version: lock.version }, profile)
  }
}

function stage({ bytes, name, mode, version }, profile) {
  const binary = path.join(profile, name)
  fs.writeFileSync(binary, bytes, { flag: 'wx', mode: 0o500 })
  return { binary, mode, version }
}

function prepare(mode, id, profile, root) {
  return stage(verify(mode, id, root), profile)
}

module.exports = { verify, prepare, previewPads }
