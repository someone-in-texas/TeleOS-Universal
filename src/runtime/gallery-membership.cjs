'use strict'
const { createHash, randomBytes } = require('node:crypto')
const { seed } = require('../packages/gallery.cjs')

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const hash = value => createHash('sha256').update(value).digest('hex')
// Preserve the preference key used by the original included Gallery.
const trust = hash([seed.source, seed.owner, seed.repository, seed.branch, seed.id, 'version'].join('\n'))

function check(ok) {
  if (!ok) throw new Error('Check the saved Gallery subscription')
}

function membership(raw) {
  if (raw === undefined) return {}
  check(raw?.format === 1 && Object.keys(raw).length === 2 && (raw.removed === true || digest(raw.instance)))
  return raw
}

function choices(storage) {
  const raw = storage.values.shopTrust
  if (raw === undefined) return new Map()
  if (raw?.version !== 1 || !Array.isArray(raw.entries) || raw.entries.length > 128) return
  const values = new Map()
  for (const row of raw.entries) {
    if (!Array.isArray(row) || row.length !== 2 || !digest(row[0]) || values.has(row[0]) ||
        !['trusted', 'review'].includes(row[1])) return
    values.set(...row)
  }
  return values
}

function galleryChoice(storage, instance) {
  try {
    const state = membership(storage.values.galleryMembership)
    const selected = choices(storage)
    if (!selected || state.removed || state.instance !== instance ||
        storage.values.galleryCatalog?.instance !== instance) return
    return selected.get(trust) ?? (instance ? 'review' : 'trusted')
  } catch { /* Preserve unreadable preferences and grant nothing. */ }
}

function saveTrust(storage, instance, value) {
  const entries = choices(storage)
  check(galleryChoice(storage, instance) && typeof value === 'boolean' && (entries.has(trust) || entries.size < 128))
  entries.set(trust, value ? 'trusted' : 'review')
  const { values } = storage
  const previous = values.shopTrust
  values.shopTrust = { version: 1, entries: [...entries] }
  try { storage.write() } catch {
    if (previous === undefined) delete values.shopTrust
    else values.shopTrust = previous
    throw new Error('The game trust setting could not be saved')
  }
}

function manual() { return Object.freeze({ format: 1, instance: randomBytes(32).toString('hex') }) }

// Publish the subscription, game trust, pad grants and daily catalog
// permission in one settings write. A stale view cannot grant access.
function changeMembership(storage, state, record) {
  const { values } = storage
  const prior = { ...values }
  const entries = choices(storage)
  check(entries && (membership(state).removed ? !record : state.instance && state.instance === record?.instance))
  entries.delete(trust)
  const slots = ['galleryMembership', 'galleryCatalog', 'galleryChecks', 'galleryChecksVersion', 'galleryPermissions', 'shopTrust']
  for (const key of slots) delete values[key]
  if (entries.size) values.shopTrust = { version: 1, entries: [...entries] }
  values.galleryMembership = state
  if (record) values.galleryCatalog = record
  try { storage.write() } catch (error) {
    for (const key of slots) {
      if (Object.hasOwn(prior, key)) values[key] = prior[key]
      else delete values[key]
    }
    throw error
  }
}

module.exports = { membership, choices, galleryChoice, saveTrust, manual, changeMembership }
