'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { githubSource } = require('../packages/identity.cjs')
const { location } = require('../packages/installed.cjs')
const { receipts } = require('./receipts.cjs')
const { releaseInfo, limitFor, manifestFor } = require('./manifest.cjs')

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function check(value) {
  if (!value) throw new Error('Review the installed package again')
}

// A checkout requires its own review. Check the directory's channel
// separately even if there is no receipt in this library.
function folderReady(folder) {
  directory(folder)
  return !info(path.join(folder, '.git'))
}

function inventory(library) {
  const { home, storage } = library
  storage.checkCurrent()
  const scope = storage.cartridgeFolder()
  // A malformed record book must not silently turn a copy into a
  // different update channel. Read both even when the shelf is empty.
  const grants = new Map(library.local.records().map(record => [record.id, record]))
  const copies = library.copies.records()
  const pinned = receipts(storage)
  const items = [], issues = [], checks = new WeakMap()
  let remaining = 32 * 1024 ** 2

  function include(view, kind) {
    const entry = location(view)
    if (!entry) return // Build resources travel with the host.
    const { folder, manifest, repository: source } = entry
    const game = kind === 'game'
    const name = game ? view.title : view.name
    const id = view.id
    try {
      if (!folderReady(folder)) {
        issues.push(name + ' · Manage this checkout locally.')
        return
      }
      if (pinned.has(id) || copies.get(id)?.pin) {
        issues.push(name + ' · Check for updates in the original shop.')
        return
      }
      if (!source) return
      if (!library.channels) {
        issues.push(name + ' · Use the update channel helper to check this folder.')
        return
      }
      if (library.channels.read(folder) !== 'direct') {
        issues.push(name + ' · This copy needs its original shop for updates.')
        return
      }
      const token = game ? (view.external ? grants.get(id)?.fingerprint : copies.get(id)?.runtime) : manifest
      function registered(current) {
        if (current) storage.checkCurrent()
        if (game) {
          check(home.games.includes(view) && !home.missingGames?.some(m => m.id === id))
          if (view.external) {
            const grant = current ? library.local.records().find(r => r.id === id) : grants.get(id)
            check(grant?.folder === folder && grant.manifest === manifest && grant.fingerprint === token)
          } else {
            const receipt = current ? library.copies.records().get(id) : copies.get(id)
            check(receipt?.manifest === manifest && receipt.runtime === token &&
              path.join(storage.cartridgeFolder(), id) === folder)
          }
        } else {
          check(home.profiles.includes(view) && view.bundled === false && view.manifest === manifest &&
            path.dirname(folder) === storage.controllerFolder())
        }
      }
      registered(false)
      const file = path.join(folder, manifestFor(kind))
      const bytes = readDirect(file, Math.min(limitFor(kind), remaining))
      remaining -= bytes.length
      const item = releaseInfo(kind, bytes)
      check(item.id === id && item.digest === manifest && item.title === name && item.upstream === source)
      const key = hash([kind, id, githubSource(source).identity])
      const binding = hash([scope, key, folder, token, manifest])
      const value = Object.freeze({ ...item, source, key, binding })
      items.push(value)
      checks.set(value, () => {
        registered(true)
        return !receipts(storage).has(id) && !library.copies.records().get(id)?.pin &&
          folderReady(folder) && library.channels?.read(folder) === 'direct' &&
          createHash('sha256').update(readDirect(file, limitFor(kind))).digest('hex') === manifest
      })
    } catch {
      issues.push(name + ' · Check the original folder and refresh the library.')
    }
  }

  for (const game of home.games) include(game, 'game')
  for (const profile of home.profiles) include(profile, 'controller')
  items.sort((a, b) => a.kind === b.kind ? a.title.localeCompare(b.title, undefined, { numeric: true }) :
    a.kind === 'game' ? -1 : 1)
  check(new Set(items.map(item => item.key)).size === items.length)
  return Object.freeze({ items: Object.freeze(items), issues: Object.freeze(issues), current(item) {
    try { return checks.get(item)?.() === true } catch { return false }
  } })
}

module.exports = { inventory }
