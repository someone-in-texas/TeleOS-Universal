'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { exportPath } = require('../packages/project.cjs')
const { portable } = require('../packages/files.cjs')
const { declaration, readGame } = require('../packages/cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { compatible } = require('./check.cjs')
const { manifestFor } = require('./manifest.cjs')
const { pinnedListing } = require('./listing.cjs')
const { checkUpdateRoute } = require('./approvals.cjs')
const { receiptKey } = require('./receipts.cjs')
const { version } = require('../../package.json')

const plans = new WeakSet()
const received = new WeakSet()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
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

function selected(tree, prefix) {
  const rows = []
  let total = 0
  for (const row of tree.entries()) {
    if (!row.path.startsWith(prefix)) continue
    const name = row.path.slice(prefix.length)
    if (name.split('/').some(part => part.startsWith('.'))) continue
    const folder = row.type === 'tree'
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
async function inspect(item, options) {
  allowed(options)
  const { reader, signal, previous, upgrade } = options
  const replacing = upgrade && receiptKey(upgrade.installed)
  if (upgrade) checkUpdateRoute(item, upgrade)
  const pin = await pinnedListing(item, { reader, signal, previous, installed: upgrade?.installed })
  allowed(options)
  const { snapshot, release, bytes, prefix } = pin
  if (!compatible(version, release.minimum) || release.network !== 'offline') throw new PackageRequirement(release)
  const manifest = manifestFor(item.kind)
  const tree = await snapshot.index()
  tree.verify(prefix + manifest, bytes)
  let payload, count, size, files, mapping
  if (item.kind === 'game') {
    const pkg = declaration(bytes)
    check(portable(pkg.id) && !pkg.id.startsWith('teleos.') && !['example.bench', 'local.orbit-arcade.relay'].includes(pkg.id))
    const { rows, total } = selected(tree, prefix)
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
  const plan = Object.freeze({ release: Object.freeze({ ...release, tag, payload }), count, size, mapping, replacing })
  return { plan, files, pin, tree, manifest }
}

async function inspectPackage(item, options) {
  const { plan, pin } = await inspect(item, options)
  await pin.snapshot.recheck()
  allowed(options)
  plans.add(plan)
  return plan
}

// Explicit confirmation triggers a fresh identity, pin, tag and tree
// review before any assets are read. Keep bytes in memory until the final
// public source recheck. File publication belongs to the host.
async function receivePackage(item, expected, options) {
  check(plans.has(expected))
  const { plan, pin, files, tree, manifest } = await inspect(item, options)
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
  }
  allowed(options)
  await snapshot.recheck()
  allowed(options)
  const hashes = Object.freeze(Object.fromEntries(Array.from(data, ([name, bytes]) => [name, hash(bytes)])))
  const receipt = Object.freeze({ files: data, hashes, plan: expected })
  received.add(receipt)
  return receipt
}

// Buffers remain mutable. Staging must still match every actual byte
// against these immutable hashes. A download can only be claimed once.
function claimExport(result) {
  check(received.delete(result))
  return result
}

module.exports = { inspectPackage, receivePackage, claimExport, PackageRequirement }
