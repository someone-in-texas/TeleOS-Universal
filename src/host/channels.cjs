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

function channels(root, id, scratch, options) {
  return channelService(prepare(root, id, scratch), scratch, options)
}

function channelService(executable, scratch, { desktop = false, readScript } = {}) {
  const prefix = readScript ? ['-I', '-B', '-S', '-c', readScript] : []
  let stream, closed = false
  function invoke(args, folders) {
    check(!closed)
    if (readScript) check(args[0] === 'read' || args[0] === 'scan')
    const binary = executable()
    // Check the staged binary on every request. Never send a mutation
    // over the read-only stream or reuse a previous marker decision.
    if (windows && desktop && (args[0] === 'read' || args[0] === 'scan')) {
      stream ||= require('./channel-reader.cjs').reader(binary, scratch, prefix)
      const codes = stream.read(folders.map(([folder]) => folder))
      if (args[0] === 'scan') return codes
      check(['D', 'P', 'R'].includes(codes))
      return codes === 'D' ? 'direct' : codes === 'P' ? 'pinned' : 'repository'
    }
    const env = {}
    const stdio = ['ignore', 'pipe', 'ignore']
    try {
      if (windows) {
        env.SystemRoot = process.env.SystemRoot
        if (args[0] === 'scan') args.push(...folders.map(([folder]) => folder))
        else args.push(folders[0][0])
      } else {
        for (const [folder, stat] of folders) {
          const fd = fs.openSync(folder, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY)
          stdio.push(fd)
          const opened = fs.fstatSync(fd, { bigint: true })
          check(opened.dev === stat.dev && opened.ino === stat.ino && opened.isDirectory())
        }
      }
      const result = spawnSync(binary, [...prefix, ...args], {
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

  // One read-only snapshot for the update list. Keep below the Windows
  // command line limit even for six 4000-character paths. POSIX receives
  // directory descriptors with the same identity checks as a single read.
  function scan(folders) {
    const found = new Map()
    const group = []
    function flush() {
      if (!group.length) return
      const labels = invoke(windows ? ['scan'] : ['scan', String(group.length)], group)
      check(labels.length === group.length && !/[^DPR?]/.test(labels))
      for (const [index, [folder, stat]] of group.entries()) {
        const label = labels[index]
        if (label === '?') continue
        try {
          directory(folder, stat)
          if (info(path.join(folder, '.git'))) continue
        } catch { continue }
        found.set(folder, label === 'D' ? 'direct' : label === 'P' ? 'pinned' : 'repository')
      }
      group.length = 0
    }
    for (const folder of new Set(folders)) {
      try {
        const stat = directory(folder)
        if (info(path.join(folder, '.git')) || (windows && folder.length > 4000)) continue
        group.push([folder, stat])
      } catch { continue }
      if (group.length === (windows ? 6 : 16)) flush()
    }
    flush()
    return found
  }

  // The helper checks the exact combination of markers for each action.
  // Both names must match and recovery stays outside normal discovery.
  function exchange(action, gap, live, backup, current, prepared) {
    const root = path.dirname(live), recovery = path.dirname(backup)
    const name = path.basename(live), shelf = path.basename(recovery)
    check(current && prepared && portable(name) && path.basename(backup) === name &&
      path.dirname(recovery) === root && /^\.teleos-recovery-[0-9a-f-]{36}$/.test(shelf))
    const parent = directory(root), hidden = directory(recovery)
    const held = path.join(recovery, '.previous')
    const first = gap === 'live' ? held : live
    const second = gap === 'backup' ? held : backup
    const before = directory(first, current), next = directory(second, prepared)
    check(before.dev === next.dev && before.dev === parent.dev && before.ino !== next.ino &&
      !info(path.join(first, '.git')) && !info(path.join(second, '.git')) && !info(path.join(recovery, '.git')) &&
      !info(gap === 'live' ? live : gap === 'backup' ? backup : held))
    const args = [action, name, shelf]
    if (gap) args.push(gap)
    const value = invoke(args, [[root, parent], [recovery, hidden], [first, before], [second, next]])
    check(!value)
    directory(root, parent)
    directory(recovery, hidden)
    directory(live, gap ? before : next)
    directory(backup, gap ? next : before)
    check(!info(held))
  }

  const reader = {
    close() {
      if (closed) return
      closed = true
      stream?.close()
    },
    scan,
    read(folder) { return inspect(folder, false) }
  }
  if (readScript) return Object.freeze({ ...reader, readOnly: true })
  return Object.freeze({
    ...reader,
    mark(folder, channel = 'pinned') {
      check(channel === 'pinned' || channel === 'repository')
      inspect(folder, channel)
    },
    checkout(folder) {
      const marker = path.join(folder, '.git', 'teleos-shop-pin')
      const value = inspect(folder, false, true)
      check(value !== 'repository')
      if (!info(marker)) return value
      check(readDirect(marker, 0, true).length === 0)
      return 'pinned'
    },
    exchange: exchange.bind(null, 'exchange', null),
    adopt: exchange.bind(null, 'adopt', null),
    undoAdoption: exchange.bind(null, 'undo-adoption', null),
    settle(action, gap, live, backup, current, prepared) {
      check(['exchange', 'adopt', 'undo-adoption'].includes(action) && ['live', 'backup'].includes(gap))
      exchange(action, gap, live, backup, current, prepared)
    }
  })
}

module.exports = { channels, channelService, verifyChannels }
