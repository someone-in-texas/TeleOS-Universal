'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { directory, info, portable, readDirect } = require('../packages/files.cjs')
const { nativeHelper } = require('./native-helper.cjs')
const windows = process.platform === 'win32'
const { verify: verifyChannels, prepare } = nativeHelper('channel')

function check(ok) {
  if (!ok) throw new Error('Could not verify the update channel on this volume')
}

function channels(root, id, scratch) {
  const executable = prepare(root, id, scratch)

  function invoke(args, folders) {
    const binary = executable()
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
    if (create) check(['pinned', 'repository'].includes(create) && !fs.readdirSync(folder).length)
    const action = create === 'pinned' ? 'mark' : create || 'read'
    const value = invoke([action], [[folder, stat]])
    directory(folder, stat)
    if (checkout) directory(dot, clone)
    else check(!info(dot))
    check(create ? value === create : ['pinned', 'repository', 'direct'].includes(value))
    return value
  }

  // The helper checks the exact combination of markers for each action.
  // Both names must match and recovery stays outside normal discovery.
  function exchange(action, live, backup, current, prepared) {
    const root = path.dirname(live), recovery = path.dirname(backup)
    const name = path.basename(live), shelf = path.basename(recovery)
    check(current && prepared && portable(name) && path.basename(backup) === name &&
      path.dirname(recovery) === root && /^\.teleos-recovery-[0-9a-f-]{36}$/.test(shelf))
    const parent = directory(root), hidden = directory(recovery)
    const before = directory(live, current), next = directory(backup, prepared)
    check(before.dev === next.dev && before.dev === parent.dev && before.ino !== next.ino &&
      !info(path.join(live, '.git')) && !info(path.join(backup, '.git')) && !info(path.join(recovery, '.previous')))
    const value = invoke([action, name, shelf], [[root, parent], [recovery, hidden],
      [live, before], [backup, next]])
    check(!value)
    directory(root, parent)
    directory(recovery, hidden)
    directory(live, next)
    directory(backup, before)
  }

  return Object.freeze({
    mark(folder, channel = 'pinned') {
      check(channel === 'pinned' || channel === 'repository')
      inspect(folder, channel)
    },
    read(folder) { return inspect(folder, false) },
    checkout(folder) {
      const marker = path.join(folder, '.git', 'teleos-shop-pin')
      const value = inspect(folder, false, true)
      check(value !== 'repository')
      if (!info(marker)) return value
      check(readDirect(marker, 0, true).length === 0)
      return 'pinned'
    },
    exchange: exchange.bind(null, 'exchange'),
    adopt: exchange.bind(null, 'adopt'),
    undoAdoption: exchange.bind(null, 'undo-adoption')
  })
}

module.exports = { channels, verifyChannels }
