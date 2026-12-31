'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual: same } = require('node:util')
const { version } = require('../../package.json')
const { shopRevision, shopSource, reviewedShop } = require('./shops.cjs')
const { publicSlots } = require('./shop-permissions.cjs')
const { ShopTrust } = require('../console/shop-trust.cjs')
const { verifiedCopy } = require('./verified-copy.cjs')
const { replaceExport } = require('./replace-export.cjs')
const { receipts, receiptKey } = require('../updates/receipts.cjs')
const { packageJob } = require('./shop-copy.cjs')
const { recheck } = require('../packages/tree.cjs')
const { installedSource, checkOrigin, movedReceipt } = require('../updates/source-channel.cjs')
const { pinnedListing } = require('../updates/listing.cjs')
const { inspectPackage, receivePackage, PackageRequirement } = require('../updates/public-package.cjs')
const { compatible, identity } = require('../updates/check.cjs')
const { declaration, saveContract } = require('../packages/cartridge.cjs')
const { location } = require('../packages/installed.cjs')
const { readDirect } = require('../packages/files.cjs')
const { compareVersions, githubSource } = require('../packages/identity.cjs')
const { requireIdle } = require('../updates/exchange-journal.cjs')

const prepared = new WeakMap(), decisions = new WeakMap()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
function check(ok) {
  if (!ok) throw new Error('The source or installation changed. Review the game again.')
}

// Eligibility is derived exclusively from a subscription and a marked
// receipt in the active library. Neither a game ID nor a public URL is a grant.
function offer(shop, item, library, replacing) {
  const { storage } = library
  const revision = shopRevision(shop)
  const installed = receipts(storage).get(item.id)
  const route = shopSource(shop, item, replacing ? installedSource(installed, revision) : undefined)
  check(route && route.change.id === item.id && item.kind === 'game' && revision.moves)
  if (replacing) {
    check(!route.spec.access && library.channels?.exchange)
    checkOrigin(installed, revision, route.change)
  }
  const trust = new ShopTrust(storage)
  check(!trust.blocked(shop))
  const trusted = trust.trusted(shop)
  const allowsPad = trusted && route.change.sameOwner && !route.spec.access
  return { ...route, shop, item, installed, trusted, allowsPad, replacing }
}

function sourceOffer(shop, item, library) {
  if (item?.kind !== 'game' || !shopRevision(shop)?.moves) return
  try { return offer(shop, item, library, !item.sourcePending) } catch {}
}

function localState(context) {
  const { shop, item, revision, library, store, replacing, controller } = context
  const { storage, home } = library
  requireIdle(storage)
  store.check(shop)
  const current = offer(shop, item, library, replacing)
  check(!controller || current.allowsPad)
  const { access, trust } = publicSlots(revision)
  const slots = shop.channel === 'public' ? [access, trust] : ['galleryPermissions', 'shopTrust', 'galleryMembership']
  const permissions = slots.map(slot => storage.values[slot])
  const view = (home.games ?? [home.game]).find(game => game?.id === item.id)
  const original = location(view)
  const manifest = original && hash(readDirect(path.join(original.folder, 'cartridge.xml'), 8 * 1024 ** 2))
  check(!original || original.manifest === manifest)
  return { current, view, evidence: structuredClone({ manifest, permissions, scope: storage.approvalScope,
    installed: current.installed, copy: library.copies.records().get(item.id),
    missing: home.missingGames?.some(game => game.id === item.id), instance: store.instance,
    trusted: current.trusted, allowsPad: current.allowsPad }) }
}

function live(context, options) {
  const { store, shop, reader, controller, library } = context
  options.signal.throwIfAborted()
  check(options.active() && options.reader === reader && options.store === store && options.library === library &&
    store.shop === shop && store.reader === context.catalogReader && controller === options.controller)
}

function revalidate(context, options) {
  live(context, options)
  const { current, view, evidence } = localState(context)
  check(view === context.view && same(evidence, context.evidence) && same(current.change, context.change) &&
    current.spec === context.spec && current.revision === context.revision)
  context.target?.current()
  if (context.observed) recheck(context.observed, () => options.signal.aborted)
}

function specFor(point, id, commit, review) {
  return { kind: 'game', repository: point.url, subdirectory: point.subdirectory, expectedID: id,
    identity: { owner: point.owner, repository: point.repository }, commit, review }
}

// Validate cartridge metadata at an exact Git tree, without starting a
// game or executing game code. External access declarations stay in force
// even when the publisher's public metadata is readable without a login.
async function metadata(spec, options, previous, requireRelease) {
  const { signal, reader } = options
  const pin = await pinnedListing(spec, { signal, reader, previous, requireRelease })
  const { release, snapshot, prefix, bytes } = pin
  const tree = await snapshot.index()
  tree.verify(prefix + 'cartridge.xml', bytes)
  const game = declaration(bytes)
  const root = prefix + game.prefix
  tree.file(root + game.entry)
  if (game.log) tree.file(root + game.log)
  if (game.icon?.src) tree.file(prefix + game.icon.src, 4 * 1024 ** 2)
  let validator
  if (game.portable) {
    const name = root + game.portable.path
    const raw = await snapshot.file(name, 131072)
    tree.verify(name, raw, 131072)
    saveContract(game, raw)
    validator = hash(raw)
  }
  check(same(await snapshot.recheck(), snapshot.revision))
  signal.throwIfAborted()
  return Object.freeze({ release, validator, tree: tree.root, portable: game.portable, head: snapshot.head?.commit })
}

function verifyReceipt(installed, release) {
  check(release.commit === installed.commit && release.branch === installed.branch &&
    release.digest === installed.digest && release.version === installed.version &&
    release.network === installed.network && (release.minimum ?? null) === installed.minimum &&
    (release.policy ?? null) === installed.policy && (release.tag?.name ?? null) === installed.tag)
}

async function branch(point, options, pin, previous, tag) {
  const { reader, signal } = options
  const { url: source, owner, repository } = point
  const access = await reader({ source, kind: 'game', owner, repository, pin, previous }, signal)
  const revision = access.revision
  identity(revision)
  if (tag) {
    const published = await access.published(tag.replace(/^v/, ''))
    check(published.name === tag && published.commit === pin)
  }
  check(revision.source === source && revision.owner === owner && revision.repository === repository &&
    (!pin || revision.commit === pin) && same(await access.recheck(), revision))
  signal.throwIfAborted()
  return revision
}

async function verifyHistory(context, options, point, current, covered) {
  const { anchors, pins } = context.change.history[point.repository]
  for (const row of anchors) if (row[7]) check(row[7][0] === current.branch)
  // Metadata for the destination already checks its immediate predecessor.
  // For a skipped repository, check the last observation on its branch too.
  for (let i = pins.length - 1; i >= 0; i--) {
    live(context, options)
    const pin = pins[i], previous = pins[i - 1]
    const tag = anchors.find(row => row[3] === pin && row[7]?.[3])?.[7][3]
    const known = covered || i < pins.length - 1 || current.commit === pin
    if ((!previous || pin === previous) && !tag && known) continue
    const revision = await branch(point, options, pin, previous === pin ? undefined : previous, tag)
    check(revision.branch === current.branch)
  }
}

async function verifySources(context, options) {
  const { change, spec, replacing, installed } = context
  const { id, from, to, previous, steps, history } = change
  const old = specFor(from, id, previous[3], previous[7])
  const older = replacing && installed.commit !== old.commit
  const original = await metadata(old, options, older ? installed.commit : undefined,
    !!previous[7]?.[3] || (replacing && !older && !!installed.tag))
  if (replacing) {
    const receipt = older ? await metadata(specFor(from, id, installed.commit), options, undefined, !!installed.tag) : original
    check(receipt.release.branch === original.release.branch)
    verifyReceipt(installed, receipt.release)
  }
  const intermediate = [], checked = new Set([to.repository])
  for (const step of steps.slice(0, -1)) {
    live(context, options)
    const revision = await branch(step.to, options)
    if (!checked.has(step.to.repository)) {
      await verifyHistory(context, options, step.to, revision, false)
      checked.add(step.to.repository)
    }
    intermediate.push(revision)
  }
  // Unrelated repositories have no common ancestry requirement. Folder
  // changes and returns to an earlier repository retain every known pin.
  const prior = history[to.repository].pins.at(-1)
  const candidate = { ...spec, access: undefined }
  const destination = await metadata(candidate, options, prior, replacing && installed.policy === 'release')
  const release = destination.release
  if (!compatible(version, release.minimum)) throw new PackageRequirement(release)
  if (replacing) check(compareVersions(release.version, installed.version) > 0)
  if (from.repository === to.repository) check(original.release.branch === release.branch)
  await verifyHistory(context, options, to, release, true)
  live(context, options)
  return { original, intermediate, destination, prior }
}

function transfer(context, options) {
  return { ...options, migration: context.installed, previous: context.verified.prior, reviewNetwork: true }
}

function links(change) {
  const from = githubSource(change.from.url).url, to = githubSource(change.to.url).url
  return Object.freeze([from, to, to + '/commit/' + change.pin])
}

// Only the host sees the context. The renderer receives formatted labels
// and button identifiers, never a launch grant, file path or link target.
async function prepareSource(shop, item, options) {
  const { library, store, reader, controller } = options
  const replacing = !item.sourcePending
  const context = { shop, item, library, store, reader, controller, replacing, revision: shopRevision(shop),
    catalogReader: store.reader }
  check(typeof controller === 'boolean' && typeof reader === 'function')
  live(context, options)
  const { current, view, evidence } = localState(context)
  Object.assign(context, current, { view, evidence })
  const { installed, change, spec, revision } = context
  if (replacing) {
    context.target = await verifiedCopy(library, installed, options.signal)
  } else if (location(view)) {
    const { folder, manifest } = location(view)
    const result = await packageJob({ folder, manifest, kind: 'game', id: item.id, observe: true }, options.signal)
    context.observed = result.records
  }
  await store.verify(shop, options)
  revalidate(context, options)
  context.verified = await verifySources(context, options)
  const { original, destination, intermediate } = context.verified
  if (replacing) {
    const plan = context.plan = await inspectPackage(spec, transfer(context, options))
    const { payload, ...release } = plan.release
    check(payload && same(release, destination.release))
  }
  revalidate(context, options)
  const review = Object.freeze({ name: shop.name, title: destination.release.title, shopVersion: shop.version,
    change, revision, replacing, controller, trusted: context.trusted, access: spec.access,
    previous: original.release, destination: destination.release, installed,
    intermediate: Object.freeze(intermediate), links: links(change), portable: destination.portable,
    size: context.plan?.size, count: context.plan?.count })
  prepared.set(review, context)
  return review
}

async function compare(context, options) {
  revalidate(context, options)
  check(same(context.verified, await verifySources(context, options)))
  await context.store.verify(context.shop, options)
  revalidate(context, options)
  return true
}

// Confirm once, against the same live catalog, trust, library, connection
// and package. A listing decision cannot be supplied to the installer.
async function acceptSource(review, options) {
  const context = prepared.get(review)
  check(prepared.delete(review) && (context.controller || options.acknowledged === true))
  const { shop, item, store, library, spec, installed, target, plan } = context
  const decision = Object.freeze({})
  try {
    if (!context.replacing) {
      await compare(context, options)
      check(options.confirm() === true)
      decisions.set(decision, context)
      return await store.acceptSource(shop, item, decision, options)
    }
    revalidate(context, options)
    const download = await receivePackage(spec, plan, transfer(context, options))
    revalidate(context, options)
    const event = { ...reviewedShop(shop, item), release: plan.release, hostVersion: version, decision }
    decisions.set(decision, context)
    const verify = () => compare(context, options)
    const confirm = () => {
      revalidate(context, options)
      return options.confirm() === true
    }
    return await replaceExport(download, event, installed, target, { ...options, library, verify, confirm })
  } finally { decisions.delete(decision) }
}

function claimListing(shop, item, decision) {
  const context = decisions.get(decision)
  check(decisions.delete(decision) && context.shop === shop && context.item === item && !context.replacing)
  return { change: context.change, spec: context.spec, release: context.verified.destination.release }
}

function checkReplacement(decision, installed, revision, listing, release) {
  const context = decisions.get(decision)
  check(context?.replacing && context.installed === installed &&
    same({ ...context.revision, policy: context.shop.policy }, revision) &&
    context.item.entryID === listing && context.plan.release === release)
  checkOrigin(installed, revision, context.change)
}

function migrationProof(decision, previous, record, consume = false) {
  const context = decisions.get(decision)
  check(context?.replacing && context.installed === previous && record.commit === context.change.pin &&
    record.digest === context.plan.release.digest && record.payload === context.plan.release.payload &&
    installedSource(record, context.revision) === context.change.to.key &&
    record.owner === context.change.to.owner && record.repository === context.change.to.repository)
  if (consume) check(decisions.delete(decision))
  const declarations = context.revision.moves
  return { declarations, binding: movedReceipt(previous, record, declarations) }
}

module.exports = { sourceOffer, prepareSource, acceptSource, claimListing, checkReplacement, migrationProof }
