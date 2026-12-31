'use strict'
const { createHash } = require('node:crypto')
const { catalog } = require('../packages/catalog.cjs')
const { githubSource, packageVersion, compareVersions } = require('../packages/identity.cjs')
const { verifiedTag } = require('./releases.cjs')
const { validCommit } = require('./history.cjs')
const { identity, packageInfo, compatible } = require('./check.cjs')

const reviews = new WeakSet()
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = text => createHash('sha256').update(text).digest('hex')
function check(ok) {
  if (!ok) throw new Error('Review the shop and this exact package version again')
}

function shopKey(revision) {
  identity(revision)
  const { source, owner, repository, branch } = revision
  return hash([source.toLowerCase(), owner, repository, branch].join('\n'))
}

function catalogKey(revision) {
  check(digest(revision.manifest))
  return hash(JSON.stringify([shopKey(revision), revision.commit, revision.manifest]))
}

function itemKey(listing, id) {
  check(typeof listing === 'string' && listing && typeof id === 'string' && id)
  return hash(JSON.stringify([listing, id]))
}

function tagFor(value, policy, version) {
  if (policy === 'release') {
    verifiedTag(value.tag, value.commit, version)
    return value.tag.name
  }
  check(value.tag === undefined)
}

// Reject a changed channel before contacting the package repository,
// then repeat the same comparison against the accepted catalog bytes.
function checkRoute(item, { installed, revision, listing }) {
  check(!item.rolling && validCommit(item.commit) && installed.shopKey === shopKey(revision) &&
    installed.listing === itemKey(listing, installed.id) &&
    installed.kind === item.kind && installed.id === item.expectedID && !item.access &&
    githubSource(installed.source).identity === githubSource(item.repository).identity &&
    installed.repository === item.identity?.repository && installed.owner === item.identity?.owner &&
    installed.subdirectory === (item.subdirectory ?? null))
}

function checkUpdateRoute(item, route) {
  checkRoute(item, route)
  check(route.installed.commit !== item.commit)
}

// Transport evidence and XML come from separate checks. Reconstruct the
// listing from the accepted bytes. A caller cannot substitute display data,
// a similarly named listing, or the source and commit of another release.
function reviewPin({ revision, bytes, listing, release, hostVersion, decision }, installed) {
  check(release.channel === undefined && installed?.channel === undefined)
  const source = shopKey(revision)
  const shop = catalog(bytes)
  check(shop.id === revision.id && shop.version === revision.version &&
    shop.policy === revision.policy && shop.manifest === revision.manifest)
  const shopTag = tagFor(revision, shop.policy, shop.version)
  const item = shop.entries.find(entry => entry.id === listing)
  check(item?.repository && item.commit && !item.access)
  identity(release)
  packageInfo(release)
  const { kind, id, commit, branch, owner, repository, subdirectory, version, policy, network, minimum,
    digest: manifest, payload } = release
  check(item.kind === kind && (!item.expectedID || item.expectedID === id) &&
    githubSource(item.repository).identity === githubSource(release.source).identity &&
    item.commit === commit && item.subdirectory === subdirectory &&
    (!item.identity || (item.identity.owner === owner && item.identity.repository === repository)) &&
    digest(payload) && compatible(hostVersion, minimum))
  packageVersion(version)
  if (decision !== undefined) {
    require('../runtime/source-review.cjs').checkReplacement(decision, installed, revision, listing, release)
    check(kind === 'game' && compareVersions(version, installed.version) > 0)
  } else if (installed) {
    // An omitted XML constraint can be supplied by the installed
    // receipt only when the live repository and ID agree with it.
    checkUpdateRoute({ ...item, expectedID: item.expectedID ?? id, identity: item.identity ?? { owner, repository } },
      { installed, revision, listing })
    check(branch === installed.branch && compareVersions(version, installed.version) > 0)
  }
  const tag = tagFor(release, installed?.policy === 'release' ? 'release' : policy, version)
  const key = itemKey(item.id, id)
  const xmlOnly = kind === 'controller'
  const pin = Object.freeze({ shopKey: source, commit, subdirectory })
  const fingerprint = hash(JSON.stringify([
    1, source, revision.commit, shopTag, shop.manifest, key, kind, id,
    release.source, owner, repository, branch, commit, subdirectory, tag,
    version, policy, minimum, network, manifest, payload, xmlOnly,
    ...(installed ? [installed.commit, installed.digest, installed.payload, installed.content] : [])
  ]))
  const review = Object.freeze({ source, key, fingerprint, pin, kind, id, version, network, xmlOnly,
    catalog: catalogKey(revision) })
  // Individual approvals can only authorize new installations.
  if (!installed) reviews.add(review)
  return review
}

// Preferences store only bounded digests. Reopening never treats unreadable
// data as permission. A fresh opt-in contains zero package approvals.
class IndividualApprovals {
  #permissions = new Map()

  constructor(data = { version: 1, entries: [] }) {
    check(data?.version === 1 && Array.isArray(data.entries) && data.entries.length <= 24)
    for (const row of data.entries) {
      check(Array.isArray(row) && row.length === 2)
      const [source, values] = row
      check(digest(source) && !this.#permissions.has(source) && Array.isArray(values) && values.length <= 128)
      const grants = new Map()
      for (const entry of values) {
        check(Array.isArray(entry) && entry.length === 2 && digest(entry[0]) && digest(entry[1]) &&
          !grants.has(entry[0]))
        grants.set(...entry)
      }
      this.#permissions.set(source, grants)
    }
  }

  snapshot() {
    return { version: 1, entries: Array.from(this.#permissions, ([key, values]) => [key, [...values]]) }
  }

  enabled(revision) { return this.#permissions.has(shopKey(revision)) }

  enable(revision) {
    const source = shopKey(revision)
    check(this.#permissions.has(source) || this.#permissions.size < 24)
    this.#permissions.set(source, new Map())
  }

  forget(revision) { this.#permissions.get(shopKey(revision))?.clear() }
  disable(revision) { this.#permissions.delete(shopKey(revision)) }

  has(revision, listing, id) {
    return this.#permissions.get(shopKey(revision))?.has(itemKey(listing, id)) === true
  }

  forgetItem(revision, listing, id) {
    this.#permissions.get(shopKey(revision))?.delete(itemKey(listing, id))
  }

  approve(review) {
    check(reviews.has(review))
    const grants = this.#permissions.get(review.source)
    check(grants && (grants.has(review.key) || grants.size < 128))
    grants.set(review.key, review.fingerprint)
  }

  revoke(review) {
    check(reviews.has(review))
    this.#permissions.get(review.source)?.delete(review.key)
  }

  allows(review) {
    return reviews.has(review) && this.#permissions.get(review.source)?.get(review.key) === review.fingerprint
  }
}

// This checks only the individual approval route for a first installation.
// It never upgrades a mapping, approves privileged output or changes a game.
function canConfirm(approvals, original, fresh, installed) {
  if (installed !== false || !approvals.allows(original)) return false
  try {
    const next = reviewPin(fresh)
    return original.fingerprint === next.fingerprint && approvals.allows(next)
  } catch { return false }
}

module.exports = { itemKey, reviewPin, checkRoute, checkUpdateRoute, IndividualApprovals, canConfirm, shopKey, catalogKey }
