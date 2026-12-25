'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const lock = require('../reference/sdl.json')
const { host } = require('./targets.cjs')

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

function prepare(mode, id, profile, root) {
  const { bytes, name, version } = verify(mode, id, root)
  const binary = path.join(profile, name)
  fs.writeFileSync(binary, bytes, { flag: 'wx', mode: 0o500 })
  return { binary, mode, version }
}

module.exports = { verify, prepare }
