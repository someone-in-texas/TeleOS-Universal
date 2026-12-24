'use strict'
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { directory, info, portable, readDirect, readLocked } = require('../packages/files.cjs')
const { location } = require('../packages/installed.cjs')
const { identity, recheck, tree } = require('../packages/tree.cjs')
const { matchesReceipt } = require('./game-copies.cjs')
const { channelOf, receipts, receiptKey } = require('../updates/receipts.cjs')
const { releaseInfo, manifestFor, limitFor } = require('../updates/manifest.cjs')
const { noOtherCopy } = require('./library.cjs')
const { packageJob } = require('./shop-copy.cjs')
const inspected = new WeakMap()

function check(ok) {
  if (!ok) throw new Error('The installed package changed. Check the original files and receipt.')
}

// A visible listing and a matching ID cannot choose an update path. Resolve
// the exact personal installation again from the host's current library.
function verifiedCopy(library, installed, signal) {
  return inspect(library, installed, signal)
}

// An unmarked mapping or shop-folder copy may declare an update source
// without having an installation receipt. Never manufacture an installed
// revision from an observation or accept a path from the review screen.
async function ownedCopy(library, scan, item, shared, signal) {
  const { id, kind, source, digest, network, policy, version, minimum } = item
  const game = kind === 'game'
  const view = (game ? library.home.games : library.home.profiles).find(row => row.id === id)
  const origin = location(view)
  check(origin && scan.owned(item) && scan.current(item))
  const folder = path.basename(origin.folder)
  const original = library.copies.records().get(id)
  const { channels } = library
  check(shared.binding === item.binding && portable(folder) &&
    shared.current.id === id && shared.current.kind === kind && shared.current.source === source &&
    shared.current.digest === digest && source === item.upstream && shared.current.network === network &&
    channels?.adopt && channels.undoAdoption &&
    (game ? folder === id && original?.manifest === digest && !original.pin && !original.direct : !original))
  const local = Object.freeze({ id, kind, source, folder, network, version: version ?? null,
    policy: policy ?? null, minimum: minimum ?? null, observed: shared.current.commit ?? null,
    digest, content: game ? original.digest : digest })
  return inspect(library, local, signal, { shared, scan, item })
}

async function inspect(library, installed, signal, adoption) {
  const { storage, home, channels } = library
  const { id, kind, digest: manifest, folder: name } = installed
  const key = adoption ? undefined : receiptKey(installed)
  const channel = adoption ? 'direct' : channelOf(installed)
  const game = kind === 'game'
  const root = game ? storage.cartridgeFolder() : storage.controllerFolder()
  const origin = directory(root)
  const folder = path.join(root, name)
  const stat = directory(folder)
  const view = (game ? home.games : home.profiles).find(item => item.id === id)
  const source = location(view)
  const copy = library.copies.records().get(id)
  const original = copy && Object.freeze({ ...copy })
  check(source?.folder === folder && source.manifest === manifest && !view.external && channels?.exchange &&
    (game ? !!adoption || matchesReceipt(original, installed) : view.bundled === false))
  const runtime = original?.runtime
  let records
  function current() {
    signal.throwIfAborted()
    storage.checkCurrent()
    check(library.channels === channels)
    const receipt = receipts(storage).get(id)
    if (adoption) check(!receipt && adoption.scan.current(adoption.item))
    else check(receiptKey(receipt) === key)
    directory(root, origin)
    directory(folder, stat)
    check(channels.read(folder) === channel && !info(path.join(folder, '.git')))
    const all = [...home.games, ...home.profiles].filter(item => item.id === id)
    check(all.length === 1 && all[0] === view && !library.local.records().some(row => row.id === id) &&
      !home.missingGames?.some(item => item.id === id) && noOtherCopy(storage, id, folder))
    const copy = library.copies.records().get(id)
    if (adoption) check(isDeepStrictEqual(copy, original))
    else check(game ? matchesReceipt(copy, installed) && copy.runtime === runtime : !copy)
    if (records) recheck(records)
    signal.throwIfAborted()
  }
  current()
  const entry = manifestFor(kind), file = path.join(folder, entry)
  if (!game) records = [[folder, identity(stat)], [file, identity(info(file))]]
  const bytes = game ? readDirect(file, limitFor(kind)) :
    readLocked(folder, { [entry]: manifest }, 65536).get(entry)
  const declaration = releaseInfo(kind, bytes)
  if (adoption) check(declaration.upstream === installed.source)
  check(declaration.id === id && (declaration.version ?? null) === installed.version && declaration.digest === manifest &&
    declaration.network === installed.network && (declaration.policy ?? null) === installed.policy &&
    (declaration.minimum ?? null) === installed.minimum)
  if (game) {
    const result = await packageJob({ folder, id, kind, manifest, pinned: true }, signal)
    check(result.digest === installed.content && result.runtime === runtime)
    records = result.records
  }
  current()
  function recovered(backup) {
    directory(root, origin)
    directory(backup, stat)
    check(channels.read(backup) === channel)
    if (game) {
      check(tree(backup, { strict: true, byteLimit: 48 * 1024 ** 2 }).digest === installed.content)
    } else readLocked(backup, { [entry]: manifest }, 65536)
  }
  const target = Object.freeze({ root, origin, folder, stat, view, key, current, recovered, channels, runtime,
    ...(adoption && { local: installed, shared: adoption.shared }) })
  inspected.set(target, library)
  return target
}

function claimTarget(target, library, key, shared) {
  check(library && inspected.get(target) === library && target.key === key && target.shared === shared &&
    inspected.delete(target))
  target.current()
}

module.exports = { verifiedCopy, ownedCopy, claimTarget }
