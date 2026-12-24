'use strict'
const { catalogKey, IndividualApprovals, canConfirm } = require('../updates/approvals.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the individual controller approvals for this library')
}
const valid = text => typeof text === 'string' && /^[a-f0-9]{64}$/.test(text)

function grants(storage, revision) {
  const saved = storage.values.galleryPermissions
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
function retireApprovals(storage, previous, next) {
  const saved = storage.values.galleryPermissions
  if (saved === undefined) return
  try {
    const access = grants(storage, previous)
    access.forget(previous)
    storage.values.galleryPermissions = record(storage, next, access)
    return () => { storage.values.galleryPermissions = saved }
  } catch {}
}

// A status row is only a hint for displaying the offline revoke action.
// Check the live document and reconstruct the full review on activation.
class GalleryPermissions {
  constructor(storage, current) {
    this.storage = storage
    this.current = current
  }

  status(revision, item) {
    try {
      check(this.current() === revision)
      const access = grants(this.storage, revision)
      return { enabled: access.enabled(revision), saved: !!item && access.has(revision, item.entryID, item.packageID) }
    } catch { return { enabled: false, saved: false, blocked: true } }
  }

  #save(revision, change) {
    check(this.current() === revision)
    const { storage } = this
    storage.checkCurrent()
    const previous = storage.values.galleryPermissions
    const access = grants(storage, revision)
    change(access)
    storage.values.galleryPermissions = record(storage, revision, access)
    try { storage.write() } catch (error) {
      if (previous === undefined) delete storage.values.galleryPermissions
      else storage.values.galleryPermissions = previous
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
      return canConfirm(grants(this.storage, revision), original, verified, installed)
    } catch { return false }
  }
}

module.exports = { GalleryPermissions, retireApprovals }
