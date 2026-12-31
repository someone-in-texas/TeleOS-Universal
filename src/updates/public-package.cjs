'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { exportPath } = require('../packages/project.cjs')
const { portable } = require('../packages/files.cjs')
const { declaration, readGame } = require('../packages/cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { compatible } = require('./check.cjs')
const { manifestFor } = require('./manifest.cjs')
const { pinnedListing, folderListing } = require('./listing.cjs')
const { repositoryListing } = require('./repository.cjs')
const { checkUpdateRoute } = require('./approvals.cjs')
const { receiptKey } = require('./receipts.cjs')
const { version } = require('../../package.json')

const plans = new WeakMap()
const received = new WeakSet()
const copies = new WeakMap()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const comet = require('../packages/comet.cjs')
const maximum = 48 * 1024 ** 2

class PackageRequirement extends Error {
  constructor(release) {
    const hint = !compatible(version, release.minimum) ? 'Requires TeleOS ' + release.minimum :
      'Requires network access'
    super(hint)
    this.hint = hint
  }
}

function check(ok) {
  if (!ok) throw new Error('Review the exact public package and its source again')
}

function allowed(options) {
  options.signal.throwIfAborted()
  check(options.active() === true && typeof options.reader === 'function')
}

function selected(tree, prefix, standalone) {
  const rows = []
  let total = 0
  for (const row of tree.entries()) {
    if (!row.path.startsWith(prefix)) continue
    const name = row.path.slice(prefix.length)
    if (name.split('/').some(part => part.startsWith('.'))) continue
    // Game development tools live at the repository root. Only the
    // identified, offline cartridge and its two notices may be installed.
    const folder = row.type === 'tree'
    if (standalone && !comet.asset(name)) {
      if (name !== 'site' && !name.startsWith('site/')) continue
      check(folder)
    }
    check(exportPath(name, folder))
    if (folder) continue
    const { sha, size, mode } = tree.file(row.path)
    total += size
    check(rows.length < 256 && total <= maximum)
    rows.push({ name, sha, size, mode })
  }
  rows.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))
  return { rows, total }
}

// First pass reads the declaration and tree, never the game payload.
// Approval covers the exact ordered file set, including the expected Git
// object ID of each file. A controller has one XML file and no companions.
async function inspect(item, options, listing) {
  allowed(options)
  const { reader, signal, previous, upgrade, shared, migration } = options
  // Preparing the destination for a proposed channel change checks it
  // independently. Replacement still requires a live source decision.
  if (migration) check(listing === pinnedListing && !upgrade && !shared &&
    migration.kind === 'game' && !migration.channel && item.expectedID === migration.id && !item.access)
  if (shared !== undefined) check(listing === repositoryListing && !upgrade && !previous)
  const replacing = migration ? receiptKey(migration) : upgrade && receiptKey(upgrade.installed)
  if (listing === folderListing) check(!upgrade && !previous)
  else if (listing === repositoryListing) {
    check(previous === undefined && (!upgrade || (Object.keys(upgrade).length === 1 &&
      upgrade.installed.channel === 'repository')))
  } else if (upgrade) checkUpdateRoute(item, upgrade)
  const pin = await listing(item, { reader, signal, previous, installed: upgrade?.installed, shared,
    ...(migration?.policy === 'release' && { requireRelease: true }),
    ...(listing === repositoryListing && options.authenticated === true && { authenticated: true }) })
  allowed(options)
  const { snapshot, release, bytes, prefix } = pin
  // Older callers cannot approve a network declaration they never display.
  // The review carries no permission to connect when starting the game.
  if (!compatible(version, release.minimum) ||
      (release.network !== 'offline' && !(options.reviewNetwork === true &&
        item.kind === 'game' && release.network === 'https'))) throw new PackageRequirement(release)
  const manifest = manifestFor(item.kind)
  const tree = await snapshot.index()
  tree.verify(prefix + manifest, bytes)
  let payload, count, size, files, mapping
  if (item.kind === 'game') {
    const pkg = declaration(bytes)
    const standalone = pkg.id === comet.id
    if (standalone) {
      check(comet.official(release) && prefix === '' && listing !== folderListing)
      comet.manifest(pkg)
    } else {
      check(portable(pkg.id) && !pkg.id.startsWith('teleos.') && !['example.bench', 'local.orbit-arcade.relay'].includes(pkg.id))
    }
    const { rows, total } = selected(tree, prefix, standalone)
    const names = new Set(rows.map(row => row.name))
    check(names.has(manifest) && names.has(pkg.prefix + pkg.entry) &&
      (!pkg.log || names.has(pkg.prefix + pkg.log)) && (!pkg.icon?.src || names.has(pkg.icon.src)))
    files = rows
    payload = hash(JSON.stringify(rows))
    count = rows.length
    size = total
  } else {
    const profile = personalProfile(bytes)
    check(portable(profile.name))
    mapping = Object.freeze({ driver: profile.driver, layout: profile.layout })
    payload = hash(bytes)
    count = 1
    size = bytes.length
  }
  const tag = release.tag && Object.freeze({ ...release.tag })
  const plan = Object.freeze({ release: Object.freeze({ ...release, tag, payload }), count, size, mapping, replacing,
    ...(shared && { shared }) })
  return { plan, files, pin, tree, manifest }
}

async function prepare(item, options, listing) {
  const { plan, pin } = await inspect(item, options, listing)
  await pin.snapshot.recheck()
  allowed(options)
  plans.set(plan, listing === folderListing ? item : listing)
  return plan
}

// Explicit confirmation triggers a fresh identity, pin, tag and tree
// review before any assets are read. Keep bytes in memory until the final
// public source recheck. File publication belongs to the host.
async function download(item, expected, options, listing) {
  check(plans.has(expected) && plans.get(expected) === (listing === folderListing ? item : listing))
  check(options.shared === expected.shared)
  const { plan, pin, files, tree, manifest } = await inspect(item, options, listing)
  check(isDeepStrictEqual(plan, expected))
  const { snapshot, prefix, bytes } = pin
  const data = new Map([[manifest, Buffer.from(bytes)]])
  if (files) {
    for (const { name } of files) {
      allowed(options)
      if (name === manifest) continue
      const path = prefix + name
      const body = await snapshot.gameFile(path)
      data.set(name, Buffer.from(tree.verify(path, body)))
    }
    check(data.size === files.length && readGame(data).manifest === expected.release.digest)
    if (expected.release.id === comet.id) {
      const { version, minimum } = expected.release
      comet.verified(data, { version, minimumTeleOSVersion: minimum ?? '0.0.0' })
    }
  }
  allowed(options)
  await snapshot.recheck()
  allowed(options)
  const hashes = Object.freeze(Object.fromEntries(Array.from(data, ([name, bytes]) => [name, hash(bytes)])))
  const recheck = listing !== pinnedListing || options.migration ? async () => {
    allowed(options)
    await snapshot.recheck()
    allowed(options)
  } : undefined
  const receipt = Object.freeze({ files: data, hashes, plan: expected, recheck })
  if (listing === folderListing) copies.set(receipt, item)
  else received.add(receipt)
  return receipt
}

// Buffers remain mutable. Staging must still match every actual byte
// against these immutable hashes. A download can only be claimed once.
function claimExport(result) {
  check(received.delete(result))
  return result
}

function claimFolder(result, item) {
  check(item && copies.get(result) === item && copies.delete(result))
  return result
}

// A folder copy, pinned export and direct download each require their
// own review, even when two plans identify the same commit.
module.exports = {
  inspectPackage: (item, options) => prepare(item, options, pinnedListing),
  receivePackage: (item, plan, options) => download(item, plan, options, pinnedListing),
  inspectRepository: (item, options) => prepare(item, options, repositoryListing),
  receiveRepository: (item, plan, options) => download(item, plan, options, repositoryListing),
  inspectFolder: (item, options) => prepare(item, options, folderListing),
  receiveFolder: (item, plan, options) => download(item, plan, options, folderListing),
  claimFolder, claimExport, PackageRequirement
}
