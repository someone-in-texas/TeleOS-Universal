'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, info, local, portable, readDirect } = require('../packages/files.cjs')
const { identity, recheck } = require('../packages/tree.cjs')
const { requireRelease } = require('./system-release.cjs')
const { targets } = require('../../targets.json')

const MiB = 1024 ** 2
const index = 'teleos-preview.json'
const entry = { win32: 'TeleOS-Universal.exe', linux: 'TeleOS-Universal', darwin: 'TeleOS-Universal.command' }
const mac = 'Electron.app/Contents/MacOS/Electron'
const cpu = { win32: [0x8664, 0xaa64], linux: [62, 183], darwin: [0x1000007, 0x100000c] }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const blocked = new Set(['myphotos', 'myshops', 'mycontrollers', 'mycartridges', 'node_modules',
  'contributor.local.conf', 'website.local.conf', 'localcartridges.txt', 'repository.json'])

function check(ok) {
  if (!ok) throw new Error('The distribution differs from its reviewed release. Preserve all copies.')
}

// Match the exact Python inventory encoding. The signed hash is checked
// separately. Parsing must not silently choose one of two duplicate keys.
function record(bytes, hash) {
  check(digest(bytes) === hash)
  const data = JSON.parse(bytes)
  const json = JSON.stringify(data, null, 2).replace(/[\u007f-\uffff]/g, c =>
    '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  check(bytes.equals(Buffer.from(json + '\n')) && data && typeof data === 'object' && !Array.isArray(data))
  return data
}

function header(data, target) {
  const { platform, arch } = target
  const machine = cpu[platform][arch === 'x64' ? 0 : 1]
  if (platform === 'linux') {
    check(data.subarray(0, 6).equals(Buffer.from([127, 69, 76, 70, 2, 1])) && data.readUInt16LE(18) === machine)
  } else if (platform === 'darwin') {
    check(data.readUInt32LE(0) === 0xfeedfacf && data.readUInt32LE(4) === machine)
  } else {
    const start = data.readUInt32LE(60)
    check(data.readUInt16LE(0) === 0x5a4d && start >= 64 && start + 6 <= data.length &&
      data.readUInt32LE(start) === 0x4550 && data.readUInt16LE(start + 4) === machine)
  }
}

function fileHash(file, stat, block, target) {
  const hash = createHash('sha256')
  const initial = identity(stat)
  check(stat.isFile() && stat.nlink === 1n)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0))
  try {
    const stable = () => check(identity(fs.fstatSync(fd, { bigint: true })) === initial)
    stable()
    let pos = 0
    while (pos < Number(stat.size)) {
      const size = fs.readSync(fd, block, 0, Math.min(block.length, Number(stat.size) - pos), pos)
      check(size > 0)
      if (pos === 0 && target) header(block.subarray(0, Math.min(size, 65536)), target)
      hash.update(block.subarray(0, size))
      pos += size
    }
    stable()
  } finally { fs.closeSync(fd) }
  check(identity(info(file)) === initial)
  return hash.digest('hex')
}

// This verifier runs in plain Node, outside the application. Never apply
// Electron's virtual ASAR filesystem to a signed package.
function verifyDownload(release, file) {
  requireRelease(release)
  check(!process.versions.electron)
  const stat = local(file)
  check(stat.size === BigInt(release.archiveBytes) && path.basename(file) === release.url.split('/').at(-1) &&
    fileHash(file, stat, Buffer.allocUnsafe(MiB)) === release.archive)
  return identity(stat)
}

function alias(name, to, members) {
  const prefix = 'Electron.app/Contents/Frameworks/'
  check(name.startsWith(prefix))
  const [folder, ...tail] = name.slice(prefix.length).split('/')
  const stem = folder.replace(/\.framework$/, '')
  check(folder !== stem && ['Electron Framework', 'ReactiveObjC', 'Squirrel', 'Mantle'].includes(stem))
  const base = prefix + folder + '/Versions/'
  if (tail.join('/') === 'Versions/Current') {
    check(to === 'A' && members[base + 'A']?.kind === 'directory')
    return
  }
  check(tail.length === 1 && [stem, 'Resources', 'Helpers', 'Libraries'].includes(tail[0]) &&
    to === 'Versions/Current/' + tail[0] && members[base + 'Current']?.kind === 'link' &&
    ['directory', 'file'].includes(members[base + 'A/' + tail[0]]?.kind))
}

function verifyMetadata(root, release, target, members) {
  const read = (name, max) => readDirect(path.join(root, name), max)
  const needed = ['LICENSE', 'LICENSES.chromium.html', 'AGENTS.md', 'resources/app/LICENSE', 'resources/app/NOTICE',
    'resources/app/src/main.cjs', 'resources/NOTICES.txt', 'resources/resources/manifest.json']
  for (const name of needed) check(members[name]?.kind === 'file' && members[name].size > 0)
  check(read('Settings/Contributor.conf', 2).equals(Buffer.from('0\n')) &&
    !members['Settings/Contributor.conf'].executable && read('version', 40).toString() === release.electron)
  const build = record(read('resources/build.json', 2 * MiB), release.payload)
  check(build.format === 1 && isDeepStrictEqual(target, build.target) && build.electron === release.electron &&
    read('resources/teleos.sha256', 65).toString() === release.payload + '\n')
  const app = JSON.parse(read('resources/app/package.json', 65536))
  check(app.name === 'teleos-universal-probe' && app.version === release.version && app.main === 'src/main.cjs')
  const files = new Map(Object.entries(build.files))
  for (const [name, item] of Object.entries(members)) {
    if (!name.startsWith('resources/') || item.kind === 'directory' ||
        ['resources/build.json', 'resources/teleos.sha256'].includes(name)) continue
    const relative = name.slice('resources/'.length)
    check(item.kind === 'file' && !item.executable && (relative === 'NOTICES.txt' ||
      /^(app|resources|presentation)\//.test(relative)))
    check(files.get(relative) === item.sha256 && files.delete(relative))
  }
  check(!files.size)
}

function verifyImage(release, root) {
  requireRelease(release)
  check(!process.versions.electron)
  const original = directory(root)
  const records = []
  const file = path.join(root, index)
  const files = [[file, info(file), release.inventory]]
  const manifest = record(readDirect(file, 2 * MiB), release.inventory)
  const { target, members } = manifest
  const platform = target.platform
  const executable = platform === 'darwin' ? mac : manifest.entry
  check(manifest.format === 1 && manifest.electron === release.electron && target.id === release.target &&
    isDeepStrictEqual(target, targets.find(t => t.id === release.target)) && manifest.entry === entry[platform] &&
    members[manifest.entry]?.kind === 'file' && members[manifest.entry].executable &&
    members[executable]?.kind === 'file' && members[executable].executable)
  const remaining = new Set(Object.keys(members))
  check(remaining.size <= 8192 && !remaining.has(index))
  let budget = 1024 * MiB
  const block = Buffer.allocUnsafe(MiB)
  const links = []
  function walk(folder, prefix, depth, stat) {
    check(depth <= 48)
    const names = new Set(), children = []
    records.push([folder, identity(stat), children])
    const stream = fs.opendirSync(folder, { encoding: 'buffer' })
    try {
      for (let item; (item = stream.readSync());) {
        const leaf = item.name.toString()
        const name = prefix + leaf
        children.push(leaf)
        if (name === index) continue
        const key = leaf.normalize().toLowerCase()
        check(Buffer.from(leaf).equals(item.name) && portable(leaf) && !names.has(key) &&
          !blocked.has(key) && remaining.delete(name) && Buffer.byteLength(name) <= 1024)
        names.add(key)
        if (name.split('/')[0].toLowerCase() === 'settings') {
          check(name === 'Settings' || name === 'Settings/Contributor.conf')
        }
        const spec = members[name]
        const child = path.join(folder, leaf)
        const stat = info(child)
        check(stat && stat.dev === original.dev)
        if (stat.isSymbolicLink()) {
          check(platform === 'darwin' && spec.kind === 'link' && fs.readlinkSync(child) === spec.to)
          alias(name, spec.to, members)
          links.push([child, spec.to])
          continue
        }
        check(!(stat.mode & 0o7000n))
        if (stat.isDirectory()) {
          check(spec.kind === 'directory')
          walk(child, name + '/', depth + 1, stat)
        } else {
          check(spec.kind === 'file' && typeof spec.executable === 'boolean' && Number.isSafeInteger(spec.size) &&
            spec.size > 0 && spec.size <= 512 * MiB && spec.size <= budget && stat.size === BigInt(spec.size) &&
            (platform === 'win32' || Boolean(stat.mode & 0o100n) === spec.executable))
          budget -= spec.size
          check(fileHash(child, stat, block, name === executable ? target : undefined) === spec.sha256)
          files.push([child, stat, spec.sha256])
        }
      }
    } finally { stream.closeSync() }
  }
  walk(root, '', 0, original)
  check(remaining.size === 0)
  verifyMetadata(root, release, target, members)
  directory(root, original)
  // A rapid edit can share the previous timestamp. Check the complete
  // byte inventory again after parsing, including the signed index. Use
  // plain Node file descriptors even for an Electron archive.
  for (const [child, stat, hash] of files) check(fileHash(child, stat, block) === hash)
  recheck(records)
  for (const [child, to] of links) check(fs.readlinkSync(child) === to)
  return Object.freeze({ folder: root, entry: path.join(root, manifest.entry), binary: path.join(root, executable),
    identity: identity(original), release })
}

module.exports = { verifyImage, verifyDownload }
