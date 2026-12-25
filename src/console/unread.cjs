'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { gameID } = require('../packages/cartridge.cjs')
const { readDirect } = require('../packages/files.cjs')

const options = { flag: 'wx', mode: 0o600 }
const limit = 256 * 1024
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
      if (!name?.startsWith(prefix) || !/^[a-f0-9]{32}\.ready$/.test(name.slice(prefix.length))) return
      const base = path.join(root, name.slice(0, -6))
      const reply = base + '.reply'
      try {
        active()
        if (info(reply) || readDirect(base + '.ready', 1, true).length !== 0) return
        const id = readDirect(base + '.id', 120).toString('utf8')
        if (!gameID(id)) return
        let result
        try { result = apply(id) } catch { result = { status: 74 } }
        active()
        const answer = JSON.stringify(result) + '\n'
        if (answer.length <= limit) fs.writeFileSync(reply, answer, options)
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

async function request(root, session, active, id, { timeout = 5000, sameLibrary = active } = {}) {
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
    const until = performance.now() + timeout
    while (performance.now() < until) {
      await wait(40)
      sameLibrary()
      if (!info(base + '.reply')) {
        active()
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
    for (const extension of ['.ready', '.id', '.reply']) {
      if (!sent.has(extension)) continue
      try {
        sameLibrary()
        const file = base + extension
        if (readDirect(file, limit, true).equals(Buffer.from(sent.get(extension)))) fs.unlinkSync(file)
      } catch {} // Preserve replaced files and libraries.
    }
  }
}

module.exports = { mark, listen, request }
