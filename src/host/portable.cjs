'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, readDirect, readLocked } = require('../packages/files.cjs')
const { electron } = require('../../targets.json')
const { previewServices } = require('./native-helper.cjs')
const { previewPads } = require('../../tools/pads.cjs')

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

function macBundle(folder) {
  const contents = path.dirname(folder)
  const app = path.dirname(contents)
  if (path.basename(folder) === 'Resources' && path.basename(contents) === 'Contents' &&
      path.basename(app).endsWith('.app')) return app
}

function portableRoot(appDir) {
  const folder = path.dirname(appDir)
  if (path.basename(appDir) !== 'app') return
  return path.basename(folder) === 'resources' ? path.dirname(folder) : macBundle(folder)
}

function matchesBuild(folder, target, digest) {
  if (path.basename(folder) === target + '-' + digest.slice(0, 16)) return true
  return (path.basename(folder) === 'resources' || target.startsWith('macos-') && !!macBundle(folder)) &&
    readDirect(path.join(folder, stamp), 65).equals(Buffer.from(digest + '\n'))
}

// The launch stamp detects an incomplete or mixed copy. It conveys no
// publisher identity. Check the archive against a trusted source separately.
function verifyPreview(appDir, target, binary, argv) {
  const root = portableRoot(appDir)
  if (!root) return
  directory(root)
  const folder = path.dirname(appDir)
  const mac = !!macBundle(folder)
  if (mac) check(target.platform === 'darwin' &&
    path.join(root, 'Contents', 'MacOS', 'TeleOS Universal Preview') === binary)
  else check(path.join(root, executable[target.platform]) === binary)
  check(!argv.some(arg => /^--(?:play|storage|read|snapshot|channels|channel-reader|power|bluetooth|controllers|virtual-controllers|usb-profile|switch-input|no-sandbox|disable-web-security|remote-debugging-port|remote-debugging-pipe)(?:=|$)/i.test(arg)))
  const manifest = readDirect(path.join(folder, 'build.json'), 2 * 1024 ** 2)
  const digest = hash(manifest)
  check(matchesBuild(folder, target.id, digest))
  const build = JSON.parse(manifest)
  check(build.format === 1 && !Object.hasOwn(build, 'profilePreview') &&
    build.electron === electron && isDeepStrictEqual(build.target, target) &&
    build.files['app/src/main.cjs'] && build.files['resources/manifest.json'])
  if (mac) {
    // Electron's locale placeholders must exist and stay empty. Check
    // these separately from the game and runtime notices beside them.
    check(Array.isArray(build.locales) && build.locales.length > 0 && build.locales.length <= 128 &&
      build.locales.every(name => typeof name === 'string' && /^[a-z]{2,3}(?:_[A-Z0-9]{2,3})?\.lproj$/.test(name)) &&
      ['AGENTS.md', 'GAME-TESTING.md', 'LICENSE', 'LICENSES.chromium.html', 'electron.icns', 'version'].every(key => build.files[key]) &&
      build.files['Settings/Contributor.conf'] === hash('0\n') && build.files.version === hash(electron))
  } else check(build.locales === undefined)
  // Check every application file, game and notice before creating state.
  const files = readLocked(folder, { ...build.files, 'build.json': digest, [stamp]: hash(digest + '\n') },
    512 * 1024 ** 2, build.locales)
  return Object.freeze({ root, prepareControllers: previewPads(build, files, target, argv),
    services: previewServices(build, files, target, argv) })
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
