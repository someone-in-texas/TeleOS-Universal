'use strict'
const path = require('node:path')
const { directory, folders, info, readDirect, readLocked } = require('../packages/files.cjs')
const { beginExport, fillExport, publish, discard } = require('../packages/install.cjs')
const { claimExport } = require('../updates/public-package.cjs')
const { manifestFor } = require('../updates/manifest.cjs')
const { channelOf, reviewExport, exportReceipt, reserveReceipt } = require('../updates/receipts.cjs')
const { unused } = require('./library.cjs')
const { packageJob } = require('./shop-copy.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the package, source and destination again')
}

// A package may not claim another item's save identity or a partially
// populated folder. Even a different case spelling is a collision.
function destination(library, release, staged) {
  const { storage, home, channels } = library
  const { id, kind } = release
  storage.checkCurrent()
  check(channels?.mark && unused(storage, home, id))
  const game = kind === 'game'
  const root = game ? storage.cartridgeFolder() : storage.controllerFolder()
  if (game) library.copies.available(id)
  const name = game ? id : release.title
  const dir = path.join(root, name)
  const names = folders(root)
  const key = name.normalize().toLowerCase()
  const matches = names.filter(n => n.normalize().toLowerCase() === key)
  if (staged) check(matches.length === 1 && matches[0] === name && staged === dir)
  else check(names.length < 128 && !matches.length && !info(dir))
  return { root, name }
}

// The caller owns focus, cancellation and live source verification.
// Activation consumes exactly one reviewed download and one final consent.
// There is no branch here for replacements or executable controller files.
async function activateExport(download, event, { library, catalog, signal, active, verify, confirm }) {
  const { files, hashes, plan, recheck } = claimExport(download)
  const { release } = plan
  const channel = channelOf(release)
  const { kind, id, digest } = release
  const manifest = manifestFor(kind)
  const mapping = kind === 'controller'
  const live = () => !signal.aborted && active() === true
  check(live() && plan.replacing === undefined && event.release === release && hashes[manifest] === digest)
  const review = reviewExport(event)
  const { root, name } = destination(library, release)
  const origin = directory(root)
  const channels = library.channels
  if (mapping) {
    const { profile, root: checked } = catalog.checkExport(files.get(manifest))
    check(root === checked && profile.name === name && profile.id === id && profile.manifest === digest)
  }
  check(live())
  let stage = beginExport(root, name, manifest, dir => {
    directory(root, origin)
    channels.mark(dir, channel)
  })
  let publishing = false, undo
  try {
    let content = digest, runtime
    if (mapping) fillExport(stage, files, hashes)
    else {
      const result = await packageJob({ stage, files, hashes, id, manifest: digest }, signal)
      stage = result.stage
      content = result.digest
      runtime = result.runtime
    }
    const receipt = exportReceipt(event, content)
    check(live() && await verify() === true && live())
    if (channel === 'repository') await recheck()
    check(live())
    publishing = true
    const folder = publish(stage, () => {
      check(live() && library.channels === channels && channels.read(stage.target) === channel)
      directory(root, origin)
      check(destination(library, release, stage.target).root === root)
      if (mapping) {
        const bytes = readDirect(stage.staged, 65536)
        const { profile, root: checked } = catalog.checkExport(bytes, stage.target)
        check(checked === root && profile.id === id && profile.name === name && profile.manifest === digest)
      }
      const copies = mapping ? undefined : library.copies.withExport(receipt, runtime)
      check(live() && confirm(review) === true && live())
      undo = reserveReceipt(library.storage, receipt, copies)
      return true
    })
    readLocked(folder, hashes)
    return receipt
  } finally {
    if (!publishing) discard(stage)
    if (!stage.published) undo?.()
  }
}

module.exports = { activateExport, destination }
