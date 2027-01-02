'use strict'
const { createHash } = require('node:crypto')
const { packageVersion, updatePolicy } = require('../packages/identity.cjs')
const { plain } = require('../packages/xml.cjs')
const { validBranch, validCommit } = require('./history.cjs')
const { numericID } = require('./check.cjs')

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const exact = (row, keys) => row && Object.keys(row).length === keys.length && keys.every(k => Object.hasOwn(row, k))
const maximum = 512

function check(ok) {
  if (!ok) throw new Error('Check the update records for this library')
}

function verify(row) {
  check(exact(row, ['key', 'binding', 'muted', 'hidden', 'origin', 'observed', 'pending']))
  check(digest(row.key) && digest(row.binding) && typeof row.muted === 'boolean' &&
    (row.hidden === null || digest(row.hidden)))
  const { origin, observed, pending } = row
  if (origin === null) return check(observed === null && pending === null)
  check(exact(origin, ['owner', 'repository', 'branch']) &&
    numericID(origin.owner) && numericID(origin.repository) && validBranch(origin.branch))
  if (observed !== null) {
    check(exact(observed, ['commit', 'tag']) && validCommit(observed.commit) &&
      (observed.tag === null || validBranch(observed.tag)))
  }
  if (pending === null) return
  check(exact(pending, ['commit', 'version', 'minimum', 'policy', 'network', 'reminder']) &&
    validCommit(pending.commit) && digest(pending.reminder) && ['offline', 'https'].includes(pending.network))
  if (pending.version !== null) plain(pending.version, 32)
  if (pending.minimum !== null) packageVersion(pending.minimum)
  updatePolicy(pending.policy ?? undefined, pending.version ?? undefined)
}

function valid(data) {
  check(exact(data, ['last', 'automatic', 'records']) && (data.last === null ||
    (Number.isSafeInteger(data.last) && data.last >= 0 && data.last < 8640000000000000)))
  const { automatic, records } = data
  check(Array.isArray(automatic) && automatic.length <= maximum && automatic.every(digest) &&
    new Set(automatic).size === automatic.length)
  check(Array.isArray(records) && records.length <= maximum)
  for (const row of records) verify(row)
  check(new Set(records.map(row => row.key)).size === records.length)
  return data
}

function read(storage) {
  storage.checkCurrent()
  const { updates, updatesInitialized } = storage.values
  if (updates === undefined && updatesInitialized === undefined) return { last: null, automatic: [], records: [] }
  check(updatesInitialized === true && exact(updates, ['version', 'data', 'checksum']) &&
    updates.version === 1 && digest(updates.checksum) && updates.checksum === hash(updates.data))
  return valid(updates.data)
}

// Mac keys mute and dismissal by package kind and ID within a library.
// The exact installation still gates every observation, pending notice
// and daily check. Older Universal builds keyed a row by source as well.
function record(data, item) {
  const key = hash([item.kind, item.id])
  const old = data.records.find(entry => entry.key === key) ?? data.records.find(entry => entry.key === item.key)
  if (old?.binding === item.binding) return old.key === key ? old : { ...old, key }
  return { key, binding: item.binding, muted: old?.muted ?? false, hidden: old?.hidden ?? null,
    origin: null, observed: null, pending: null }
}

function history(data, item) {
  const { origin, observed } = record(data, item)
  if (!observed) return { origin }
  const { commit, tag } = observed
  return { origin, observed: { ...origin, kind: item.kind, id: item.id, source: item.source,
    installedDigest: item.digest, installedCommit: item.commit,
    commit, tag: tag === null ? undefined : { name: tag, commit } } }
}

function resultFor(data, item, result) {
  const row = { ...record(data, item), pending: null }
  if (result) {
    const { owner, repository, branch, commit, version, minimum, policy, network } = result.release
    row.origin = { owner, repository, branch }
    if (result.observation) {
      row.observed = { commit: result.observation.commit, tag: result.observation.tag?.name ?? null }
    }
    if (result.available) {
      check(typeof result.reminder === 'string' && result.reminder)
      row.pending = { commit, version: version ?? null, minimum: minimum ?? null,
        policy: policy ?? null, network, reminder: hash(result.reminder) }
    }
  }
  return row
}

function save(storage, prior, fields) {
  const { last = prior.last, automatic = prior.automatic, rows = [] } = fields
  // Replace an older entry for this exact installation in the same write.
  const changed = new Set(rows.map(row => row.binding))
  const records = new Map(prior.records.filter(row => !changed.has(row.binding)).map(row => [row.key, row]))
  for (const row of rows) records.set(row.key, row)
  const data = valid(structuredClone({ last, automatic, records: [...records.values()] }))
  const current = read(storage)
  check(hash(prior) === hash(current))
  const { values } = storage
  const previous = values.updates
  const choice = values.packageChecks
  // Consent for a specific binding stays in the checked records. The
  // separate preference can never authorize a request on its own.
  if (fields.automatic !== undefined) values.packageChecks = automatic.length > 0
  else if (fields.packageChecks !== undefined) values.packageChecks = fields.packageChecks
  values.updates = { version: 1, data, checksum: hash(data) }
  values.updatesInitialized = true
  try {
    storage.write()
    return structuredClone(data)
  } catch (error) {
    if (choice === undefined) delete values.packageChecks
    else values.packageChecks = choice
    if (previous) values.updates = previous
    else {
      delete values.updatesInitialized
      delete values.updates
    }
    throw error
  }
}

module.exports = { read, record, history, resultFor, save }
