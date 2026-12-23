'use strict'
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const matrix = require('../targets.json')
const manifest = require('../package.json')
const lock = require('../package-lock.json')

const systems = { win32: 'windows', linux: 'linux', darwin: 'macos' }
const cpus = ['x64', 'arm64']

function archive(target) {
  return `electron-v${matrix.electron}-${target.platform}-${target.arch}.zip`
}

function validate(config = matrix) {
  assert.equal(config.format, 1)
  assert.equal(config.electron, manifest.devDependencies.electron)
  assert.equal(config.electron, lock.packages['node_modules/electron'].version)
  assert.match(config.electron, /^\d+\.\d+\.\d+$/)
  const expected = new Set(Object.values(systems).flatMap(os => cpus.map(cpu => os + '-' + cpu)))
  const hashes = new Set()
  for (const target of config.targets) {
    const { id, platform, arch, support, sha256 } = target
    assert.ok(expected.delete(id), 'unknown or duplicate target')
    assert.equal(id, systems[platform] + '-' + arch)
    assert.equal(support, platform === 'darwin' ? 'development' : 'primary')
    assert.match(sha256, /^[a-f0-9]{64}$/)
    assert.ok(!hashes.has(sha256), 'reused runtime digest')
    hashes.add(sha256)
  }
  assert.equal(expected.size, 0, 'incomplete matrix')
  return config.targets
}

function verifyDependencies() {
  const checksums = require('electron/checksums.json')
  assert.equal(require('electron/package.json').version, matrix.electron)
  for (const target of validate()) {
    assert.equal(checksums[archive(target)], target.sha256)
    const { platform, arch } = target
    const prebuild = platform === 'darwin' ? 'darwin-universal'
      : [platform, arch, platform === 'linux' ? 'gnu' : 'msvc'].join('-')
    assert.ok(existsSync(join(__dirname, '..', 'node_modules', '@electron-internal',
      'extract-zip', 'index.' + prebuild + '.node')), 'missing extractor for ' + target.id)
  }
}

function select(id) {
  const target = validate().find(row => row.id === id)
  if (!target) throw new Error('Unknown target. See npm run targets.')
  return target
}

function host() {
  return select(systems[process.platform] + '-' + process.arch)
}

if (require.main === module) {
  verifyDependencies()
  for (const target of matrix.targets) {
    console.log(target.id.padEnd(15), target.support.padEnd(12), archive(target))
  }
  console.log('Verified configuration and dependency metadata only.')
}
module.exports = { validate, verifyDependencies, select, host, archive }
