'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { gameID } = require('../packages/cartridge.cjs')
const { readDirect } = require('../packages/files.cjs')

const options = { flag: 'wx', mode: 0o600 }
const limit = 256 * 1024
const wakeTimes = [250, 750, 1750, 3750]
const info = file => fs.lstatSync(file, { throwIfNoEntry: false })

function mark(history, games, id) {
  const game = games.find(item => item.id === id)
  if (!game) return { status: 64, ids: games.map(item => item.id) }
  history.markUnread(game)
  return { status: 0 }
}

// Keep one writer even during a playtest. Only a new request for this
// lock owner is eligible. Never scan or replay a previous session's files.
// The client closes the ID file before publishing an empty ready marker.
function listen(root, session, active, apply) {
  const prefix = '.unread-' + session + '-'
  let watcher
  try {
    watcher = fs.watch(root, { persistent: false }, (_, name) => {
      if (!name?.startsWith(prefix)) return
      const match = /^([a-f0-9]{32})\.(ready|wake[1-4])$/.exec(name.slice(prefix.length))
      if (!match) return
      const base = path.join(root, prefix + match[1])
      const reply = base + '.reply'
      try {
        active()
        if (readDirect(base + '.ready', 1, true).length !== 0) return
        const id = readDirect(base + '.id', 120).toString('utf8')
        if (!gameID(id)) return
        // Claim the request before touching history. Duplicate events cannot
        // apply it again, even if writing the acknowledgement later fails.
        const fd = fs.openSync(reply, 'wx', 0o600)
        try {
          active()
          let result
          try { result = apply(id) } catch { result = { status: 74 } }
          active()
          const answer = JSON.stringify(result) + '\n'
          if (answer.length <= limit) fs.writeFileSync(fd, answer)
        } finally { fs.closeSync(fd) }
      } catch {
        // An incomplete or withdrawn request must never stop the console.
      }
    })
    watcher.on('error', () => watcher.close())
    return watcher
  } catch {
    // Some filesystems cannot watch a directory. The in-app action and
    // the command with the console closed still work.
  }
}

function accepted(value) {
  if (value?.status === 0 || value?.status === 74) return { status: value.status }
  if (value?.status === 64 && Array.isArray(value.ids) && value.ids.every(gameID)) {
    return { status: 64, ids: value.ids }
  }
  throw new Error('Invalid console reply')
}

async function request(root, session, active, id, { timeout = 5000, sameLibrary = active, beforeReady = false } = {}) {
  if (!gameID(id)) throw new Error('Invalid cartridge ID')
  const base = path.join(root, '.unread-' + session + '-' + randomUUID().replaceAll('-', ''))
  const sent = new Map()
  function publish(extension, text) {
    active()
    fs.writeFileSync(base + extension, text, options)
    sent.set(extension, text)
  }
  try {
    publish('.id', id)
    publish('.ready', '')
    const start = performance.now()
    const until = start + timeout
    let wake = 0
    // A standalone CLI request has no window or listener of its own.
    // Its reply comes from another process. Keep Chromium from starting
    // and recreating userData during teardown. In the console itself
    // always yield to the event loop so the listener can answer.
    const pause = beforeReady && new Int32Array(new SharedArrayBuffer(4))
    while (performance.now() < until) {
      if (pause) Atomics.wait(pause, 0, 0, 40)
      else await wait(40)
      sameLibrary()
      const reply = info(base + '.reply')
      if (!reply || reply.size === 0) {
        active()
        // Some watchers miss a creation just after startup. Signal the same
        // request again without rewriting any file or extending its deadline.
        const now = performance.now()
        if (!reply && wake < wakeTimes.length && now < until && now - start >= wakeTimes[wake]) {
          publish('.wake' + ++wake, '')
        }
        continue
      }
      const answer = readDirect(base + '.reply', limit, true).toString('utf8')
      if (!answer.endsWith('\n')) continue
      const result = accepted(JSON.parse(answer))
      sent.set('.reply', answer)
      return result
    }
    throw new Error('No confirmation from the open console')
  } finally {
    // Remove the ID and ready marker before withdrawing the reply.
    for (const [extension, text] of sent) {
      try {
        sameLibrary()
        const file = base + extension
        if (readDirect(file, limit, true).equals(Buffer.from(text))) fs.unlinkSync(file)
      } catch {} // Preserve replaced files and libraries.
    }
  }
}

module.exports = { mark, listen, request }
