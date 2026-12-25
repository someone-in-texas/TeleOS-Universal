'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { target: native, issuer, sha } = require('./distribution.cjs')
const { scratch } = require('../tools/scratch.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { version } = require('../package.json')
const { electron } = require('../targets.json')

function home(t) {
  const dir = fs.mkdtempSync(path.join(scratch().temp, 'Console distribution '))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function header({ platform, arch }) {
  const bytes = Buffer.alloc(512)
  const n = arch === 'arm64' ? 1 : 0
  if (platform === 'linux') {
    bytes.set([127, 69, 76, 70, 2, 1])
    bytes.writeUInt16LE([62, 183][n], 18)
  } else if (platform === 'darwin') {
    bytes.writeUInt32LE(0xfeedfacf)
    bytes.writeUInt32LE(0x1000007 + 5 * n, 4)
  } else {
    bytes.write('MZ')
    bytes.writeUInt32LE(80, 60)
    bytes.write('PE', 80)
    bytes.writeUInt16LE([0x8664, 0xaa64][n], 84)
  }
  return bytes
}

const pretty = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')

// Inert headers and small stand-ins for the exact file layout. These
// directories cannot launch a desktop app. Extracting is a test double.
function packageAt(base, { target = native, revision = 1, source = issuer(), edit, changed = {} } = {}) {
  const folder = fs.mkdtempSync(path.join(base, 'Download '))
  const root = path.join(folder, 'Extracted')
  const entry = { darwin: 'TeleOS-Universal.command', win32: 'TeleOS-Universal.exe', linux: 'TeleOS-Universal' }[target.platform]
  const binary = target.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : entry
  const data = {
    LICENSE: 'Electron', 'LICENSES.chromium.html': 'Runtime terms', 'AGENTS.md': 'Player agreement',
    'Settings/Contributor.conf': '0\n', version: electron, [entry]: 'launcher', [binary]: header(target),
    'resources/app/NOTICE': 'Notice', 'resources/app/LICENSE': 'Terms', 'resources/NOTICES.txt': 'Index',
    'resources/app/package.json': JSON.stringify({ name: 'teleos-universal-probe', version, main: 'src/main.cjs' }),
    'resources/app/src/main.cjs': '// inert build ' + revision,
    'resources/resources/manifest.json': '{}'
  }
  const links = {}
  edit?.(data, { links, binary, entry })
  const files = Object.fromEntries(Object.entries(data).filter(([name]) => name.startsWith('resources/'))
    .map(([name, bytes]) => [name.slice(10), sha(bytes)]))
  const build = pretty({ format: 1, files, target, electron })
  data['resources/build.json'] = build
  data['resources/teleos.sha256'] = sha(build) + '\n'
  const members = {}
  for (const [name, value] of Object.entries({ ...data, ...links })) {
    for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) {
      members[dir] = { kind: 'directory' }
    }
    members[name] = Object.hasOwn(links, name) ? { kind: 'link', to: value } : {
      kind: 'file', size: Buffer.byteLength(value), sha256: sha(value), executable: name === binary || name === entry
    }
  }
  const inventory = pretty({ format: 1, entry, target, electron, members })
  data['teleos-preview.json'] = inventory
  const bytes = Buffer.from('inert archive ' + sha(inventory))
  const signed = source.envelope(revision, { target: target.id, inventory: sha(inventory), payload: sha(build),
    archive: sha(bytes), archiveBytes: bytes.length, ...changed })
  const release = signed.review()
  const archive = path.join(folder, path.basename(release.url))
  fs.writeFileSync(archive, bytes, { flag: 'wx' })
  function extract(dir) {
    for (const [name, bytes] of Object.entries(data)) {
      const file = path.join(dir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, bytes, { flag: 'wx', mode: name === binary || name === entry ? 0o700 : 0o600 })
    }
    for (const [name, to] of Object.entries(links)) {
      const file = path.join(dir, name)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.symlinkSync(to, file)
    }
  }
  fs.mkdirSync(root)
  extract(root)
  const file = name => path.join(root, name)
  return { signed, release, archive, root, entry, binary, file, extract, folder }
}

function installHome(t) {
  const base = home(t)
  const storage = openStorage(base)
  storage.values.settings = { label: 'Disposable library' }
  storage.write()
  storage.close()
  const library = path.join(base, 'console-v1')
  const root = path.join(base, 'Selected installation')
  const source = issuer()
  const make = (revision, args) => packageAt(base, { source, revision, ...args })
  const initial = make(1)
  const { key, source: url, target } = initial.signed.trust
  const trust = Object.freeze({ key, source: url, target })
  const input = (pkg = initial, action = 'install') => ({
    root, library, action, archive: pkg.archive, url: pkg.release.url,
    signature: pkg.signed.signature, bytes: pkg.signed.bytes
  })
  return { root, library, base, trust, initial, input, make }
}

module.exports = { home, packageAt, installHome, header }
