'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { beginExport, fillExport, publish, discard } = require('../packages/install.cjs')
const { directory, readDirect, readLocked } = require('../packages/files.cjs')
const { claimExport } = require('../updates/public-package.cjs')
const { channelOf, reviewExport, exportReceipt, receiptKey, reserveReceipt } = require('../updates/receipts.cjs')
const { manifestFor } = require('../updates/manifest.cjs')
const { packageJob } = require('./shop-copy.cjs')
const { claimTarget } = require('./verified-copy.cjs')

function check(ok) {
  if (!ok) throw new Error('Review the installed package and its proposed update again.')
}

function copies(library, record, installed, runtime) {
  if (!record.xmlOnly) return library.copies.withExport(record, runtime, installed)
}

// Save just the two receipts and corresponding launch registrations.
// Keep all other preferences, browser storage and secrets out of recovery.
function saveRecovery(recovery, prior, record, oldCopy, newCopies) {
  const copy = newCopies?.entries.find(row => row.id === record.id)
  const text = JSON.stringify({ format: 1, before: { receipt: prior, copy: oldCopy },
    after: { receipt: record, copy } }, null, 2) + '\n'
  const file = path.join(recovery, '.receipts.json')
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600, flush: true })
  check(readDirect(file, 65536).toString() === text)
  return Object.freeze({ id: record.id, name: path.basename(recovery), version: prior.version,
    metadata: createHash('sha256').update(text).digest('hex'), before: receiptKey(prior), after: receiptKey(record) })
}

function matches(folder, stat) {
  try { return !!directory(folder, stat) } catch { return false }
}

// Failure can arrive after a successful system call. Use both identities
// to decide whether to reverse it. Never guess which directory is which.
function restore(target, backup, next) {
  const { channels, folder, stat } = target
  if (matches(folder, next) && matches(backup, stat)) {
    channels.exchange(folder, backup, next, stat)
  }
  target.recovered(folder)
  directory(backup, next)
}

// All network checks and worker jobs finish before the single synchronous
// activation. The previous marked folder is retained even on success.
async function replaceExport(download, event, installed, target, services) {
  const { library, catalog, active, signal, verify, confirm } = services
  const { files, hashes, plan, recheck } = claimExport(download)
  const { release } = plan
  const channel = channelOf(release)
  const { id, kind, digest } = release
  const manifest = manifestFor(kind)
  const live = () => !signal.aborted && active() === true
  check(live() && event.release === release && hashes[manifest] === digest &&
    plan.replacing === receiptKey(installed))
  claimTarget(target, library, plan.replacing)
  const review = reviewExport(event, installed)
  const { root, origin, folder, stat, channels } = target
  const mapping = kind === 'controller'
  function profile(bytes) {
    const result = catalog.checkReplacement(bytes, folder, installed)
    check(result.manifest === digest && result.id === id && result.name === release.title)
  }
  if (mapping) profile(files.get(manifest))
  directory(root, origin)
  const recovery = path.join(root, '.teleos-recovery-' + randomUUID())
  fs.mkdirSync(recovery, { mode: 0o700 })
  const hidden = directory(recovery)
  let stage
  try {
    stage = beginExport(recovery, installed.folder, manifest, dir => {
      directory(root, origin)
      directory(recovery, hidden)
      channels.mark(dir, channel)
    })
    const next = directory(stage.target)
    let content = digest, runtime
    if (mapping) fillExport(stage, files, hashes)
    else {
      const result = await packageJob({ stage, files, hashes, id, manifest: digest }, signal)
      stage = result.stage
      content = result.digest
      runtime = result.runtime
    }
    const record = exportReceipt(event, content, installed)
    check(live() && await verify() === true && live())
    if (channel === 'repository') await recheck()
    check(live())
    const oldCopy = library.copies.records().get(id)
    const newCopies = copies(library, record, installed, runtime)
    const backup = publish(stage, () => {
      directory(recovery, hidden)
      directory(stage.target, next)
      check(channels.read(stage.target) === channel)
      if (mapping) profile(readDirect(stage.staged, 65536))
      target.current()
      return live() && confirm(review) === true && live()
    })
    // The linked manifest is still hidden. Check its bytes before any
    // visible change and keep enough information for offline diagnosis.
    readLocked(backup, hashes)
    directory(recovery, hidden)
    const saved = saveRecovery(recovery, installed, record, oldCopy, newCopies)
    target.current()
    check(live())
    try {
      channels.exchange(folder, backup, stat, next)
      directory(recovery, hidden)
      directory(folder, next)
      target.recovered(backup)
      check(channels.read(folder) === channel)
      readLocked(folder, hashes)
      if (mapping) profile(readDirect(path.join(folder, manifest), 65536))
      check(live())
      reserveReceipt(library.storage, record, newCopies, installed, saved)
    } catch (error) {
      try { restore(target, backup, next) } catch {
        throw new Error('Update interrupted. Preserve both folders and check the recovery copy.',
          { cause: error })
      }
      throw error
    }
    return record
  } finally {
    if (!stage?.published) {
      discard(stage)
      try {
        directory(root, origin)
        directory(recovery, hidden)
        fs.rmdirSync(recovery)
      } catch { /* Keep unexpected files and changed folders. */ }
    }
  }
}

module.exports = { replaceExport }
