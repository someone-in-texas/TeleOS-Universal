'use strict'
const path = require('node:path')
const { directory, folders, info, readDirect, readLocked } = require('../packages/files.cjs')
const { beginExport, fillExport, discard } = require('../packages/install.cjs')
const { publishNew } = require('./new-copy.cjs')
const { claimExport, claimFolder } = require('../updates/public-package.cjs')
const { folderEntry } = require('./shops.cjs')
const { receipt: copyReceipt } = require('./game-copies.cjs')
const { manifestFor } = require('../updates/manifest.cjs')
const { channelOf, reviewExport, exportReceipt, reserveReceipt } = require('../updates/receipts.cjs')
const { unused } = require('./library.cjs')
const { requireIdle } = require('../updates/exchange-journal.cjs')
const { packageJob } = require('./shop-copy.cjs')
const { projectCurrent, reserveProject } = require('./shared-project.cjs')

function check(ok) {
  if (!ok) throw new Error('Check the package, source and destination again')
}

// A package may not claim another item's save identity or a partially
// populated folder. Even a different case spelling is a collision.
function copyDestination(library, release, staged, project) {
  const { storage, home } = library
  requireIdle(storage)
  const { id, kind } = release
  storage.checkCurrent()
  if (project) projectCurrent(project, library, release)
  check(unused(storage, home, id, !!project))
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

function destination(library, release, staged, project) {
  check(library.channels?.mark)
  return copyDestination(library, release, staged, project)
}

async function activateExport(download, event, services) {
  const result = claimExport(download)
  const { release } = result.plan
  const { project } = services
  check(event.release === release && event.shared === result.plan.shared && project?.shared === event.shared)
  if (project) projectCurrent(project, services.library, release)
  const review = reviewExport(event)
  return activate(result, services, review, channelOf(release), (content, runtime) => {
    const receipt = exportReceipt(event, content)
    const { library } = services
    const copies = receipt.xmlOnly ? undefined : library.copies.withExport(receipt, runtime)
    const save = write => reserveReceipt(library.storage, receipt, copies, { write })
    const reserve = project ? write => reserveProject(project, library, release, () => save(write)) : save
    return { receipt, reserve }
  })
}

// A folder is a new personal copy, with no shop pin or direct repository
// receipt. Only the host's original projection can claim its download.
async function activateFolder(download, shop, item, services) {
  const spec = folderEntry(shop, item)
  const result = claimFolder(download, spec)
  const { plan } = result
  const { release } = plan
  check(release.kind === item.kind && release.id === item.id && release.digest === spec.digest &&
    release.subdirectory === item.folder && release.catalog === shop.manifest && release.listing === item.entryID)
  return activate(result, services, plan, undefined, (content, runtime) => {
    const xmlOnly = item.kind === 'controller'
    const game = !xmlOnly && copyReceipt(shop, item, content, runtime)
    return { receipt: { id: item.id, xmlOnly },
      reserve: write => game ? services.library.copies.reserve(game, write) : write(services.library.storage) }
  })
}

// Every new copy requires the same checks on the source, live consent,
// staged files and vacant destination. Replacement is a separate operation.
async function activate(result, { library, catalog, signal, active, verify, confirm, project }, review, channel, prepare) {
  const { files, hashes, plan, recheck } = result
  const { release } = plan
  const { kind, id, digest } = release
  const manifest = manifestFor(kind)
  const mapping = kind === 'controller'
  const live = () => !signal.aborted && active() === true
  check(live() && plan.replacing === undefined && hashes[manifest] === digest)
  check(!project || channel === 'repository' && project.shared === plan.shared)
  const location = channel ? destination : copyDestination
  const { root, name } = location(library, release, undefined, project)
  const origin = directory(root)
  const channels = library.channels
  if (mapping) {
    const { profile, root: checked } = catalog.checkExport(files.get(manifest))
    check(root === checked && profile.name === name && profile.id === id && profile.manifest === digest)
  }
  check(live())
  let stage = beginExport(root, name, manifest, dir => {
    directory(root, origin)
    if (channel) channels.mark(dir, channel)
  })
  let publishing = false
  try {
    let content = digest, runtime
    if (mapping) fillExport(stage, files, hashes)
    else {
      const result = await packageJob({ stage, files, hashes, id, manifest: digest }, signal)
      stage = result.stage
      content = result.digest
      runtime = result.runtime
    }
    check(live() && await verify() === true && live())
    if (channel !== 'pinned') await recheck()
    check(live())
    const { receipt, reserve } = prepare(content, runtime)
    publishing = true
    publishNew(library.storage, stage, id, channel ?? 'direct', () => {
      check(live() && library.channels === channels)
      if (channel) check(channels.read(stage.target) === channel)
      else if (channels) check(channels.read(stage.target) === 'direct')
      directory(root, origin)
      check(location(library, release, stage.target, project).root === root)
      if (mapping) {
        const bytes = readDirect(stage.staged, 65536)
        const { profile, root: checked } = catalog.checkExport(bytes, stage.target)
        check(checked === root && profile.id === id && profile.name === name && profile.manifest === digest)
      }
      check(live() && confirm(review) === true && live())
      return true
    }, reserve, folder => readLocked(folder, hashes))
    return receipt
  } finally {
    if (!publishing) discard(stage)
  }
}

module.exports = { activateExport, activateFolder, destination, copyDestination }
