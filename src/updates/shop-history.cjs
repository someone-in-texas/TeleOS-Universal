'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { gameID } = require('../packages/cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { sourceKey } = require('../packages/subscription.cjs')
const { validBranch, validCommit } = require('./history.cjs')
const { numericID, identity, packageInfo } = require('./check.cjs')
const { verifiedTag } = require('./releases.cjs')
const { shopKey } = require('./approvals.cjs')

const historyLimit = 2 * 1024 ** 2
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function check(ok) {
  if (!ok) throw new Error('Check the shop’s saved listing identities')
}

function index(rows) {
  check(Array.isArray(rows) && rows.length <= 4096)
  const prior = new Map(), ids = new Map()
  for (const row of rows) {
    check(Array.isArray(row) && (row.length === 7 || row.length === 8))
    const [key, kind, id, pin, last, owner, repository, review] = row
    check(typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) && !prior.has(key))
    check(kind === 'game' || kind === 'controller')
    check((pin === null || (pin === last && validCommit(pin))) && (last === null || validCommit(last)))
    check((owner === null && repository === null) || (numericID(owner) && numericID(repository)))
    if (id !== null) {
      check(!ids.has(id) && (kind === 'game' ? gameID(id) : controllerID(id)))
      ids.set(id, key)
    }
    const copy = row.slice(0, 7)
    if (row.length === 8) {
      check(id && owner && Array.isArray(review) && review.length === 4)
      const [branch, commit, manifest, tag] = review
      check(validBranch(branch) && validCommit(commit) && typeof manifest === 'string' &&
        /^[a-f0-9]{64}$/.test(manifest))
      if (tag !== null) {
        check(typeof tag === 'string')
        verifiedTag({ name: tag, commit }, commit, tag.replace(/^v/, ''))
      }
      copy.push(Object.freeze([...review]))
    }
    prior.set(key, Object.freeze(copy))
  }
  return { prior, ids }
}

// Retain a source across shelf changes and withdrawals. Dropping a pin
// makes the listing ineligible for approval, but cannot erase its last
// history anchor. New sources can wait for an explicit preview request.
function reconcileShop(shop, previous = [], restoring = false) {
  const { prior, ids } = index(previous)
  const changed = []
  for (const item of shop.entries) {
    const key = sourceKey(item.sourceKey), old = prior.get(key)
    const id = item.packageID ?? item.expectedID ?? old?.[2] ?? null
    const pin = item.commit ?? null, last = pin ?? old?.[4] ?? null
    const owner = item.identity?.owner ?? old?.[5] ?? null
    const repository = item.identity?.repository ?? old?.[6] ?? null
    if (old) {
      check(old[1] === item.kind && (!old[2] || id === old[2]) &&
        (!old[5] || (owner === old[5] && repository === old[6])))
      if (pin && pin !== old[3]) {
        const retained = owner && { owner, repository }
        changed.push({ item: { ...item, expectedID: id ?? undefined, identity: retained ?? undefined },
          previous: old[4] ?? undefined })
      }
    }
    if (id) {
      check(!ids.has(id) || ids.get(id) === key)
      ids.set(id, key)
    }
    const row = Object.freeze([key, item.kind, id, pin, last, owner, repository, ...(old?.slice(7) ?? [])])
    if (restoring) check(isDeepStrictEqual(old, row))
    prior.set(key, row)
  }
  check(prior.size <= 4096)
  return { history: Object.freeze([...prior.values()]), changed }
}

function checkReview(previous, { branch, commit, digest, tag }) {
  const review = Object.freeze([branch, commit, digest, tag?.name ?? null])
  if (previous) {
    check(previous[0] === branch)
    if (previous[1] === commit) check(isDeepStrictEqual(previous, review))
    if (previous[3] && previous[3] === review[3]) check(previous[1] === commit)
  }
  return review
}

// A preview can establish missing IDs for one accepted source. A later
// change of layout, pin or media cache cannot reset that identity. There
// is no install permission here. A publisher can move a branch forward
// but cannot reuse the same tag for a different commit.
function rememberListing(history, item, release) {
  const { prior, ids } = index(history)
  const { source, kind, id, owner, repository, commit, tag, policy, version } = release
  identity(release)
  packageInfo(release)
  if (policy === 'release') verifiedTag(tag, commit, version)
  else check(tag === undefined)
  const key = sourceKey(source.toLowerCase() + (release.subdirectory ? '/' + release.subdirectory : ''))
  const row = prior.get(key)
  check(row && !item.folder && !item.access && item.repository === source && item.kind === kind &&
    item.subdirectory === release.subdirectory && (!item.expectedID || item.expectedID === id) &&
    (item.commit ?? null) === row[3] && (!row[3] || row[3] === commit))
  if (item.identity) check(item.identity.owner === owner && item.identity.repository === repository)
  check(row[1] === kind && (!row[2] || row[2] === id) && (!ids.has(id) || ids.get(id) === key) &&
    (!row[5] || row[5] === owner && row[6] === repository))
  const review = checkReview(row[7], release)
  prior.set(key, Object.freeze([key, kind, id, row[3], row[4], owner, repository, review]))
  return Object.freeze([...prior.values()])
}

function encodeHistory(revision, history) {
  index(history)
  const format = history.some(row => row.length === 8) ? 2 : 1
  const bytes = Buffer.from(JSON.stringify({ format, key: shopKey(revision), history }) + '\n')
  check(bytes.length <= historyLimit)
  return { bytes, digest: digest(bytes) }
}

function readHistory(revision, bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length <= historyLimit && digest(bytes) === expected)
  const value = JSON.parse(bytes)
  check(Object.keys(value).length === 3 && value.key === shopKey(revision))
  const history = Object.freeze([...index(value.history).prior.values()])
  check(value.format === (history.some(row => row.length === 8) ? 2 : 1))
  return history
}

module.exports = { reconcileShop, rememberListing, checkReview, encodeHistory, readHistory, historyLimit }
