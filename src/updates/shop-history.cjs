'use strict'
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { gameID } = require('../packages/cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { sourceKey } = require('../packages/subscription.cjs')
const { validCommit } = require('./history.cjs')
const { numericID } = require('./check.cjs')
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
    check(Array.isArray(row) && row.length === 7)
    const [key, kind, id, pin, last, owner, repository] = row
    check(typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) && !prior.has(key))
    check(kind === 'game' || kind === 'controller')
    check((pin === null || (pin === last && validCommit(pin))) && (last === null || validCommit(last)))
    check((owner === null && repository === null) || (numericID(owner) && numericID(repository)))
    if (id !== null) {
      check(!ids.has(id) && (kind === 'game' ? gameID(id) : controllerID(id)))
      ids.set(id, key)
    }
    prior.set(key, Object.freeze([...row]))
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
    const id = item.packageID ?? old?.[2] ?? null
    const pin = item.commit ?? null, last = pin ?? old?.[4] ?? null
    const owner = item.identity?.owner ?? old?.[5] ?? null
    const repository = item.identity?.repository ?? old?.[6] ?? null
    if (old) {
      check(old[1] === item.kind && (!old[2] || id === old[2]) &&
        (!old[5] || (owner === old[5] && repository === old[6])))
      if (pin && pin !== old[3]) changed.push({ item, previous: old[4] ?? undefined })
    }
    if (id) {
      check(!ids.has(id) || ids.get(id) === key)
      ids.set(id, key)
    }
    const row = Object.freeze([key, item.kind, id, pin, last, owner, repository])
    if (restoring) check(isDeepStrictEqual(old, row))
    prior.set(key, row)
  }
  check(prior.size <= 4096)
  return { history: Object.freeze([...prior.values()]), changed }
}

function encodeHistory(revision, history) {
  index(history)
  const bytes = Buffer.from(JSON.stringify({ format: 1, key: shopKey(revision), history }) + '\n')
  check(bytes.length <= historyLimit)
  return { bytes, digest: digest(bytes) }
}

function readHistory(revision, bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length <= historyLimit && digest(bytes) === expected)
  const value = JSON.parse(bytes)
  check(value.format === 1 && Object.keys(value).length === 3 && value.key === shopKey(revision))
  return Object.freeze([...index(value.history).prior.values()])
}

module.exports = { reconcileShop, encodeHistory, readHistory, historyLimit }
