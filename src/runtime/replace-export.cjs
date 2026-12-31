'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { beginExport, fillExport, publish, discard } = require('../packages/install.cjs')
const { directory, readDirect, readLocked } = require('../packages/files.cjs')
const { claimExport } = require('../updates/public-package.cjs')
const { channelOf, reviewExport, exportReceipt, receiptKey, localKey, reserveReceipt } = require('../updates/receipts.cjs')
const { manifestFor } = require('../updates/manifest.cjs')
const { requireIdle, beginExchange, finishExchange } = require('../updates/exchange-journal.cjs')
const { packageJob } = require('./shop-copy.cjs')
const { claimTarget } = require('./verified-copy.cjs')

function check(ok) {
  if (!ok) throw new Error('Review the installed package and its proposed update again.')
}

function copies(library, record, installed, runtime, local) {
  if (!record.xmlOnly) return library.copies.withExport(record, runtime, installed, local)
}

// Save only the prior state, receipt and corresponding registrations.
// Keep all other preferences, browser storage and secrets out of recovery.
function saveRecovery(recovery, prior, record, oldCopy, newCopies, local, decision) {
  const copy = newCopies?.entries.find(row => row.id === record.id)
  const before = local ? { local, copy: oldCopy } : { receipt: prior, copy: oldCopy }
  const move = decision && require('./source-review.cjs').migrationProof(decision, prior, record)
  const text = JSON.stringify({ format: move ? 3 : local ? 2 : 1, before, after: { receipt: record, copy },
    ...(move && { move }) }, null, 2) + '\n'
  const file = path.join(recovery, '.receipts.json')
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600, flush: true })
  check(readDirect(file, 65536).toString() === text)
  return Object.freeze({ id: record.id, name: path.basename(recovery), version: (prior ?? local).version,
    metadata: createHash('sha256').update(text).digest('hex'),
    before: local ? localKey(local, record) : receiptKey(prior), after: receiptKey(record) })
}

function matches(folder, stat) {
  try { return !!directory(folder, stat) } catch { return false }
}

// Failure can arrive after a successful system call. Use both identities
// to decide whether to reverse it. Never guess which directory is which.
function restore(target, backup, next) {
  const { channels, folder, stat } = target
  if (matches(folder, next) && matches(backup, stat)) {
    if (target.local) channels.undoAdoption(folder, backup, next, stat)
    else channels.exchange(folder, backup, next, stat)
  }
  target.recovered(folder)
  directory(backup, next)
}

// All network checks and worker jobs finish before the single synchronous
// activation. The previous folder is retained even on success.
async function replaceExport(download, event, installed, target, services) {
  const { library, catalog, active, signal, verify, confirm } = services
  requireIdle(library.storage)
  const { files, hashes, plan, recheck } = claimExport(download)
  const { release } = plan
  const channel = channelOf(release)
  const { id, kind, digest } = release
  const manifest = manifestFor(kind)
  const live = () => !signal.aborted && active() === true
  check(live() && event.release === release && hashes[manifest] === digest && plan.shared === event.shared)
  if (plan.shared) check(!installed && !plan.replacing && channel === 'repository' && target?.local)
  else check(installed && plan.replacing === receiptKey(installed) && !target?.local)
  claimTarget(target, library, plan.replacing, plan.shared)
  const review = reviewExport(event, installed)
  const { root, origin, folder, stat, channels, local } = target
  const original = installed ?? local
  const mapping = kind === 'controller'
  function profile(bytes) {
    const result = catalog.checkReplacement(bytes, folder, original)
    check(result.manifest === digest && result.id === id && result.name === release.title)
  }
  if (mapping) profile(files.get(manifest))
  directory(root, origin)
  const recovery = path.join(root, '.teleos-recovery-' + randomUUID())
  fs.mkdirSync(recovery, { mode: 0o700 })
  const hidden = directory(recovery)
  let stage
  try {
    stage = beginExport(recovery, original.folder, manifest, dir => {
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
    const record = exportReceipt(event, content, installed, local)
    check(live() && await verify() === true && live())
    if (channel === 'repository' || event.decision) await recheck()
    check(live())
    const oldCopy = library.copies.records().get(id)
    const newCopies = copies(library, record, installed, runtime, local)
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
    const saved = saveRecovery(recovery, installed, record, oldCopy, newCopies, local, event.decision)
    target.current()
    check(live())
    const pending = beginExchange(library.storage, target, record, saved, hidden, next)
    try {
      target.current()
      check(live())
      if (local) channels.adopt(folder, backup, stat, next)
      else channels.exchange(folder, backup, stat, next)
      directory(recovery, hidden)
      directory(folder, next)
      target.recovered(backup)
      check(channels.read(folder) === channel)
      readLocked(folder, hashes)
      if (mapping) profile(readDirect(path.join(folder, manifest), 65536))
      check(live())
      finishExchange(library.storage, pending,
        () => reserveReceipt(library.storage, record, newCopies, { previous: installed, backup: saved, local, decision: event.decision }))
    } catch (error) {
      try {
        restore(target, backup, next)
        finishExchange(library.storage, pending)
      } catch {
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
