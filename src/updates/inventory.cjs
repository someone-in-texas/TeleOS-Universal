'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { githubSource } = require('../packages/identity.cjs')
const { location } = require('../packages/installed.cjs')
const { matchesReceipt } = require('../runtime/game-copies.cjs')
const { relative, originals } = require('../runtime/game-grants.cjs')
const { receipts, receiptBook, receiptKey, channelOf } = require('./receipts.cjs')
const { fromReceipt, linkedRepository } = require('./repository.cjs')
const { checkRoute, catalogKey } = require('./approvals.cjs')
const { releaseInfo, limitFor, manifestFor } = require('./manifest.cjs')

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function check(value) {
  if (!value) throw new Error('Review the installed package again')
}

// A checkout requires its own review. Check the directory's channel
// separately even if there is no receipt in this library.
function folderReady(folder, expected) {
  directory(folder, expected)
  return !info(path.join(folder, '.git'))
}

function inventory(library, lookup) {
  const { home, storage } = library
  storage.checkCurrent()
  const scope = storage.cartridgeFolder()
  // A malformed record book must not silently turn a copy into a
  // different update channel. Read both even when the shelf is empty.
  const grants = new Map(library.local.records().map(record => [record.id, record]))
  const copies = library.copies.records()
  const { book, recovery } = receiptBook(storage)
  const items = [], issues = [], checks = new WeakMap()
  const listings = new WeakMap()
  const direct = new WeakMap()
  const projects = new WeakSet()
  const owned = new WeakSet()
  const archived = new Set()
  try {
    for (const record of originals(storage)) archived.add(record.id)
  } catch { issues.push('Check the saved locations of original game folders.') }
  let remaining = 32 * 1024 ** 2

  function plan(view, kind) {
    const entry = location(view)
    if (!entry) return // Build resources travel with the host.
    const { folder, repository: upstream } = entry
    const name = kind === 'game' ? view.title : view.name
    const id = view.id
    try {
      if (!folderReady(folder)) return { issue: name + ' · Manage this checkout locally.' }
      const receipt = book.get(id)
      const channel = receipt ? channelOf(receipt) : 'direct'
      const route = channel === 'pinned' ? lookup?.(id, receipt.shopKey) : undefined
      if (copies.get(id)?.direct && channel !== 'repository') {
        return { issue: name + ' · Check the original repository receipt.' }
      }
      if ((channel === 'pinned' || copies.get(id)?.pin) && !route) {
        return { issue: name + ' · Check for updates in the original shop.' }
      }
      const source = receipt?.source ?? upstream
      if (!source) return
      if (!library.channels) return { issue: name + ' · Use the update channel helper to check this folder.' }
      return { view, kind, name, entry, receipt, channel, route, source }
    } catch {
      return { issue: name + ' · Check the original folder and refresh the library.' }
    }
  }

  function include({ view, kind, name, entry, receipt, channel, route, source }, markers) {
    const { folder, manifest, repository: upstream } = entry
    const game = kind === 'game'
    const managed = channel === 'repository'
    const id = view.id
    try {
      const marker = markers ? markers.get(folder) : library.channels.read(folder)
      check(['direct', 'pinned', 'repository'].includes(marker))
      if (marker !== channel) {
        issues.push(name + (managed || marker === 'repository' ? ' · Check the original repository receipt.' :
          ' · This copy needs its original shop for updates.'))
        return
      }
      const token = game ? (view.external ? grants.get(id)?.fingerprint : copies.get(id)?.runtime) : manifest
      const saved = receipt && receiptKey(receipt)
      let pin
      if (receipt) {
        check(receipt.kind === kind && receipt.digest === manifest && !view.external &&
          folder === path.join(game ? scope : storage.controllerFolder(), receipt.folder))
      }
      if (route) {
        checkRoute(route.spec, { ...route, installed: receipt })
        pin = Object.freeze({ shopKey: receipt.shopKey, catalog: catalogKey(route.revision),
          source: route.revision.source, commit: receipt.commit, offered: route.spec.commit,
          subdirectory: receipt.subdirectory ?? undefined })
      }
      function registered(current) {
        if (current) storage.checkCurrent()
        const copy = current ? library.copies.records().get(id) : copies.get(id)
        if (receipt) {
          if (current) {
            check(receiptKey(receipts(storage).get(id)) === saved)
            if (route) {
              const active = lookup(id, receipt.shopKey)
              check(catalogKey(active.revision) === pin.catalog && active.spec === route.spec &&
                active.listing === route.listing && active.instance === route.instance)
            }
          }
          check(game ? matchesReceipt(copy, receipt) : !copy)
        } else if (current) check(!copy?.pin && !copy?.direct && !receipts(storage).has(id))
        if (game) {
          check(home.games.includes(view) && !home.missingGames?.some(m => m.id === id))
          if (view.external) {
            const grant = current ? library.local.records().find(r => r.id === id) : grants.get(id)
            check(grant?.folder === folder && grant.manifest === manifest && grant.fingerprint === token)
          } else {
            check(copy?.manifest === manifest && copy.runtime === token &&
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
      check(item.id === id && item.digest === manifest && item.title === name && item.upstream === upstream)
      if (receipt) check((item.version ?? null) === receipt.version && (item.policy ?? null) === receipt.policy &&
        (item.minimum ?? null) === receipt.minimum && item.network === receipt.network)
      const identity = [kind, id, githubSource(source).identity]
      if (managed) identity.push('repository', receipt.owner, receipt.repository, receipt.branch)
      else if (receipt) identity.push(receipt.shopKey, receipt.listing, receipt.branch)
      const key = hash(identity)
      const fields = [scope, key, folder, token, manifest]
      if (managed) fields.push(saved)
      if (pin) fields.push(saved, pin.catalog, pin.offered)
      // Re-adding the same shop can resume its original receipt, but a
      // previous automatic check cannot opt the new subscription in.
      if (route?.instance) fields.push(route.instance)
      const previous = recovery.get(id)?.version
      const origin = managed ? { ...fromReceipt(receipt), direct: saved, previous,
        xmlOnly: receipt.xmlOnly, installedDigest: manifest } : receipt && {
        pin, owner: receipt.owner, repository: receipt.repository,
        branch: receipt.branch, commit: receipt.commit, tag: receipt.tag, previous }
      const value = Object.freeze({ ...item, source, key, binding: hash(fields), ...origin })
      if (!receipt && game && view.external && relative(scope, folder) === undefined) projects.add(value)
      // A shop folder game already has an independent local registration.
      // A loose game, even inside MyCartridges, is still a reference.
      if (!receipt && !view.external && (game ? copies.has(id) : !copies.has(id)) && !grants.has(id)) owned.add(value)
      items.push(value)
      if (route) listings.set(value, route.spec)
      if (managed) direct.set(value, receipt)
      function verify(group, expected) {
        registered(true)
        if (!folderReady(folder, expected)) return false
        const marker = group ? group.get(folder) : library.channels?.read(folder)
        return marker === channel && createHash('sha256').update(readDirect(file, limitFor(kind))).digest('hex') === manifest
      }
      checks.set(value, { folder, verify })
    } catch {
      issues.push(name + ' · Check the original folder and refresh the library.')
    }
  }

  // A scan is only for display. Never reuse its results between the
  // update list and the review, or when acting on an approved source.
  function scan(folders) {
    if (folders.length < 2 || !library.channels?.scan) return
    const markers = library.channels.scan(folders)
    check(markers instanceof Map)
    return markers
  }

  function current(item) {
    try { return checks.get(item)?.verify() === true } catch { return false }
  }

  function review(selection) {
    if (!selection.length) return false
    if (selection.length === 1 || !library.channels?.scan) return selection.every(current)
    try {
      const rows = selection.map(item => checks.get(item))
      const folders = rows.map(row => row.folder)
      // Tie the helper reply to the same directory through the manifest
      // check, even when it takes multiple batches to read all markers.
      const identities = folders.map(folder => directory(folder))
      const markers = scan(folders)
      return rows.every((row, i) => row.verify(markers, identities[i])) &&
        folders.every((folder, i) => folderReady(folder, identities[i]))
    } catch { return false }
  }

  const plans = [...home.games.map(game => plan(game, 'game')),
    ...home.profiles.map(profile => plan(profile, 'controller'))].filter(Boolean)
  const markers = scan(plans.filter(row => row.entry).map(row => row.entry.folder))
  for (const row of plans) {
    if (row.issue) issues.push(row.issue)
    else include(row, markers)
  }
  items.sort((a, b) => a.kind === b.kind ? a.title.localeCompare(b.title, undefined, { numeric: true }) :
    a.kind === 'game' ? -1 : 1)
  check(new Set(items.map(item => item.key)).size === items.length)
  return Object.freeze({ items: Object.freeze(items), issues: Object.freeze(issues), review, current, project(item) {
    return projects.has(item)
  }, owned(item) {
    return owned.has(item)
  }, original(item) {
    return direct.has(item) && item.kind === 'game' && archived.has(item.id)
  }, lists(item, spec) {
    return !!spec && listings.get(item) === spec
  }, recommended(item, spec, details) {
    if (!direct.has(item) || !details) return false
    try {
      linkedRepository(spec, details, direct.get(item))
      return true
    } catch { return false }
  }, route(item) {
    check(item.pin && this.current(item))
    return listings.get(item)
  } })
}

module.exports = { inventory }
