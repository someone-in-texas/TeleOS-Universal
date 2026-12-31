'use strict'
const { catalogKey, shopKey, IndividualApprovals, canConfirm } = require('../updates/approvals.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the individual controller approvals for this library')
}
const valid = text => typeof text === 'string' && /^[a-f0-9]{64}$/.test(text)

function publicSlots(revision) {
  const key = shopKey(revision)
  return { access: 'shopPermissions-' + key, trust: 'shopGames-' + key, checks: 'shopChecks-' + key,
    checksVersion: 'shopChecks-' + key + 'Version' }
}

// Removal and fresh subscription both clear every opt-in in the same
// settings write. Never carry an orphaned approval into a re-added shop.
function resetPublic(storage, revision) {
  const before = {}
  for (const key of Object.values(publicSlots(revision))) {
    if (!Object.hasOwn(storage.values, key)) continue
    before[key] = storage.values[key]
    delete storage.values[key]
  }
  return () => Object.assign(storage.values, before)
}

function grants(storage, revision, slot) {
  const saved = storage.values[slot]
  check(valid(storage.approvalScope))
  if (saved === undefined) return new IndividualApprovals()
  check(saved?.format === 1 && valid(saved.scope) && valid(saved.catalog) && saved.access)
  if (saved.scope !== storage.approvalScope) return new IndividualApprovals()
  const access = new IndividualApprovals(saved.access)
  check(saved.access.entries.length <= 1 && (!saved.access.entries.length || access.enabled(revision)))
  if (saved.catalog !== catalogKey(revision)) access.forget(revision)
  return access
}

function record(storage, revision, access) {
  return { format: 1, scope: storage.approvalScope, catalog: catalogKey(revision), access: access.snapshot() }
}

// Update the catalog and retire the old approvals in a single document
// write. A damaged preference is preserved and cannot authorize a package.
function retireApprovals(storage, previous, next, slot = 'galleryPermissions') {
  const saved = storage.values[slot]
  if (saved === undefined) return
  try {
    const access = grants(storage, previous, slot)
    access.forget(previous)
    storage.values[slot] = record(storage, next, access)
    return () => { storage.values[slot] = saved }
  } catch {}
}

// A status row is only a hint for displaying the offline revoke action.
// Check the live document and reconstruct the full review on activation.
class GalleryPermissions {
  constructor(storage, current, slot = 'galleryPermissions') {
    this.storage = storage
    this.current = current
    this.slot = slot
  }

  status(revision, item) {
    try {
      check(this.current() === revision)
      const access = grants(this.storage, revision, this.slot)
      return { enabled: access.enabled(revision), saved: !!item && access.has(revision, item.entryID, item.packageID) }
    } catch { return { enabled: false, saved: false, blocked: true } }
  }

  #save(revision, change) {
    check(this.current() === revision)
    const { storage, slot } = this
    storage.checkCurrent()
    const previous = storage.values[slot]
    const access = grants(storage, revision, slot)
    change(access)
    storage.values[slot] = record(storage, revision, access)
    try { storage.write() } catch (error) {
      if (previous === undefined) delete storage.values[slot]
      else storage.values[slot] = previous
      throw error
    }
  }

  enable(revision) { this.#save(revision, access => access.enable(revision)) }
  disable(revision) { this.#save(revision, access => access.disable(revision)) }

  approve(revision, review) {
    check(review.catalog === catalogKey(revision))
    this.#save(revision, access => access.approve(review))
  }

  revoke(revision, item) {
    this.#save(revision, access => access.forgetItem(revision, item.entryID, item.packageID))
  }

  allows(revision, original, verified, installed) {
    try {
      check(this.current() === revision && original.catalog === catalogKey(revision))
      this.storage.checkCurrent()
      return canConfirm(grants(this.storage, revision, this.slot), original, verified, installed)
    } catch { return false }
  }
}

module.exports = { GalleryPermissions, retireApprovals, resetPublic, publicSlots }
