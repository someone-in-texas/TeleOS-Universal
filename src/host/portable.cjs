'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, readDirect, readLocked } = require('../packages/files.cjs')
const { electron } = require('../../targets.json')

const hash = data => createHash('sha256').update(data).digest('hex')
const stamp = 'teleos.sha256'
const executable = {
  darwin: 'Electron.app/Contents/MacOS/Electron',
  linux: 'TeleOS-Universal',
  win32: 'TeleOS-Universal.exe'
}

function check(value) {
  if (!value) throw new Error('Expected the complete Universal preview for this computer')
}

function portableRoot(appDir) {
  const folder = path.dirname(appDir)
  if (path.basename(folder) === 'resources' && path.basename(appDir) === 'app') return path.dirname(folder)
}

function matchesBuild(folder, target, digest) {
  if (path.basename(folder) === target + '-' + digest.slice(0, 16)) return true
  return path.basename(folder) === 'resources' &&
    readDirect(path.join(folder, stamp), 65).equals(Buffer.from(digest + '\n'))
}

// The launch stamp detects an incomplete or mixed copy. It conveys no
// publisher identity. Check the archive against a trusted source separately.
function verifyPreview(appDir, target, binary, argv) {
  const root = portableRoot(appDir)
  if (!root) return
  directory(root)
  check(path.join(root, executable[target.platform]) === binary)
  check(!argv.some(arg => /^--(?:play|storage|read|snapshot|channels|power|bluetooth|controllers|virtual-controllers|usb-profile|no-sandbox|disable-web-security|remote-debugging-port|remote-debugging-pipe)(?:=|$)/i.test(arg)))
  const folder = path.dirname(appDir)
  const manifest = readDirect(path.join(folder, 'build.json'), 2 * 1024 ** 2)
  const digest = hash(manifest)
  check(matchesBuild(folder, target.id, digest))
  const build = JSON.parse(manifest)
  check(build.format === 1 && build.electron === electron && isDeepStrictEqual(build.target, target) &&
    build.files['app/src/main.cjs'] && build.files['resources/manifest.json'])
  // Check every application file, game and notice before creating state.
  readLocked(folder, { ...build.files, 'build.json': digest, [stamp]: hash(digest + '\n') }, 512 * 1024 ** 2)
  return root
}

function exclusions(appDir, temp, sessions) {
  const root = portableRoot(appDir)
  if (root) return [root, temp, path.resolve(sessions, '../..')]
  const checkout = path.resolve(appDir, '../../..')
  return [path.join(checkout, '.local'), path.join(checkout, 'out'), temp]
}

function scratch(temp) {
  const parent = fs.realpathSync(temp)
  directory(parent)
  return fs.mkdtempSync(path.join(parent, 'universal-'))
}

module.exports = { portableRoot, matchesBuild, verifyPreview, exclusions, scratch }
