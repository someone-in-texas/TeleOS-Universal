'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, info, portable, readDirect } = require('../packages/files.cjs')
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

  function invoke(args, folders) {
    directory(scratch, base)
    check(hash(readDirect(binary, maximum)) === expected)
    const env = {}
    const stdio = ['ignore', 'pipe', 'ignore']
    try {
      if (windows) {
        env.SystemRoot = process.env.SystemRoot
        args.push(folders[0][0])
      } else {
        for (const [folder, stat] of folders) {
          const fd = fs.openSync(folder, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY)
          stdio.push(fd)
          const opened = fs.fstatSync(fd, { bigint: true })
          check(opened.dev === stat.dev && opened.ino === stat.ino && opened.isDirectory())
        }
      }
      const result = spawnSync(binary, args, {
        env, cwd: scratch, stdio, windowsHide: true, timeout: 2500, maxBuffer: 64, encoding: 'utf8'
      })
      check(!result.error && result.status === 0 && !result.signal)
      return result.stdout.replace(/\r?\n$/, '')
    } finally {
      for (const fd of stdio.slice(3)) fs.closeSync(fd)
    }
  }

  function inspect(folder, create, checkout = false) {
    const stat = directory(folder)
    const dot = path.join(folder, '.git')
    const clone = checkout && directory(dot)
    if (!checkout) check(!info(dot))
    if (create) check(!fs.readdirSync(folder).length)
    const value = invoke([create ? 'mark' : 'read'], [[folder, stat]])
    directory(folder, stat)
    if (checkout) directory(dot, clone)
    else check(!info(dot))
    check(value === 'pinned' || (!create && value === 'direct'))
    return value
  }

  // Both directories must carry the native marker and share the same
  // basename. A generated recovery folder stays outside normal discovery.
  function exchange(live, backup, current, prepared) {
    const root = path.dirname(live), recovery = path.dirname(backup)
    const name = path.basename(live), shelf = path.basename(recovery)
    check(current && prepared && portable(name) && path.basename(backup) === name &&
      path.dirname(recovery) === root && /^\.teleos-recovery-[0-9a-f-]{36}$/.test(shelf))
    const parent = directory(root), hidden = directory(recovery)
    const before = directory(live, current), next = directory(backup, prepared)
    check(before.dev === next.dev && before.dev === parent.dev && before.ino !== next.ino &&
      !info(path.join(live, '.git')) && !info(path.join(backup, '.git')) && !info(path.join(recovery, '.previous')))
    const value = invoke(['exchange', name, shelf], [[root, parent], [recovery, hidden],
      [live, before], [backup, next]])
    check(!value)
    directory(root, parent)
    directory(recovery, hidden)
    directory(live, next)
    directory(backup, before)
  }

  return Object.freeze({
    mark(folder) { inspect(folder, true) },
    read(folder) { return inspect(folder, false) },
    checkout(folder) {
      const marker = path.join(folder, '.git', 'teleos-shop-pin')
      const value = inspect(folder, false, true)
      if (!info(marker)) return value
      check(readDirect(marker, 0, true).length === 0)
      return 'pinned'
    },
    exchange
  })
}

module.exports = { channels, verifyChannels }
