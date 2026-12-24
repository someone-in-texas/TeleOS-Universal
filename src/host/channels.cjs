'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { host } = require('../../tools/targets.cjs')
const windows = process.platform === 'win32'
const name = 'teleos-channel' + (windows ? '.exe' : '')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const maximum = 2 * 1024 * 1024

function check(ok) {
  if (!ok) throw new Error('Could not verify the shop update channel on this volume')
}

// Require a specific host build. Never discover an executable by searching
// PATH, a writable user library or a downloaded package.
function verifyChannels(root, id) {
  check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
  const folder = path.join(root, 'out', 'channel-' + id)
  directory(folder)
  check(isDeepStrictEqual(fs.readdirSync(folder).sort(), ['helper.json', name]))
  const manifest = readDirect(path.join(folder, 'helper.json'), 1024)
  check(hash(manifest) === id)
  const bytes = readDirect(path.join(folder, name), maximum)
  const source = hash(readDirect(path.join(root, 'native/channels.c'), 65536))
  check(isDeepStrictEqual(JSON.parse(manifest), {
    format: 1, target: host().id, source, binary: hash(bytes)
  }))
  return bytes
}

function channels(root, id, scratch) {
  const bytes = verifyChannels(root, id)
  const expected = hash(bytes)
  const base = directory(scratch)
  const binary = path.join(scratch, name)
  fs.writeFileSync(binary, bytes, { flag: 'wx', mode: 0o500 })

  function inspect(folder, create) {
    const stat = directory(folder)
    check(!info(path.join(folder, '.git')))
    if (create) check(!fs.readdirSync(folder).length)
    directory(scratch, base)
    check(hash(readDirect(binary, maximum)) === expected)
    const args = [create ? 'mark' : 'read']
    const env = {}
    const stdio = ['ignore', 'pipe', 'ignore']
    let fd
    try {
      if (windows) {
        env.SystemRoot = process.env.SystemRoot
        args.push(folder)
      } else {
        fd = fs.openSync(folder, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY)
        const opened = fs.fstatSync(fd, { bigint: true })
        check(opened.dev === stat.dev && opened.ino === stat.ino && opened.isDirectory())
        stdio.push(fd)
      }
      const result = spawnSync(binary, args, {
        env, cwd: scratch, stdio, windowsHide: true, timeout: 2500, maxBuffer: 64, encoding: 'utf8'
      })
      check(!result.error && result.status === 0 && !result.signal)
      directory(folder, stat)
      check(!info(path.join(folder, '.git')))
      const value = result.stdout.replace(/\r?\n$/, '')
      check(value === 'pinned' || (!create && value === 'direct'))
      return value
    } finally {
      if (fd !== undefined) fs.closeSync(fd)
    }
  }
  return Object.freeze({
    mark(folder) { inspect(folder, true) },
    read(folder) { return inspect(folder, false) }
  })
}

module.exports = { channels, verifyChannels }
