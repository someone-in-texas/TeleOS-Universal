'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { scratch } = require('../tools/scratch.cjs')
const { host } = require('../tools/targets.cjs')
const { openStorage } = require('../src/console/storage.cjs')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { activateExport } = require('../src/runtime/public-install.cjs')
const { inspectPackage, receivePackage } = require('../src/updates/public-package.cjs')
const { catalog } = require('../src/packages/catalog.cjs')
const { previous, game, xml } = require('./public-gallery.cjs')
const { source, mapping } = require('./public-package.cjs')

const extra = '<repository>https://github.com/example/other</repository>'

function testChannels() {
  const inode = dir => fs.statSync(dir, { bigint: true }).ino
  const marked = new Map()
  const channels = {
    mark(dir, channel = 'pinned') {
      if (fs.readdirSync(dir).length) throw new Error('Not empty')
      marked.set(inode(dir), channel)
    },
    read(dir) { return marked.get(inode(dir)) ?? 'direct' },
    settle(action, gap, live, backup, current, prepared) {
      const held = path.join(path.dirname(backup), '.previous')
      const first = gap === 'live' ? held : live, second = gap === 'backup' ? held : backup
      const target = gap === 'live' ? live : backup
      const a = channels.read(first), b = channels.read(second)
      const allowed = action === 'exchange' ? a !== 'direct' && a === b :
        action === 'adopt' ? a === 'direct' && b === 'repository' :
        action === 'undo-adoption' && a === 'repository' && b === 'direct'
      if (!allowed || inode(first) !== current.ino || inode(second) !== prepared.ino ||
          fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error('Changed')
      fs.renameSync(held, target)
    },
    // Test directories only. The real host uses its native exchange helper.
    exchange(live, backup, before, after) {
      const marker = channels.read(live)
      if (marker === 'direct') throw new Error('Unmarked')
      swap(marker, marker, live, backup, before, after)
    }
  }
  function swap(first, second, live, backup, before, after) {
    if (inode(live) !== before.ino || inode(backup) !== after.ino ||
        channels.read(live) !== first || channels.read(backup) !== second) throw new Error('Changed')
    const held = path.join(path.dirname(backup), '.previous')
    fs.renameSync(live, held)
    fs.renameSync(backup, live)
    fs.renameSync(held, backup)
  }
  channels.adopt = swap.bind(null, 'direct', 'repository')
  channels.undoAdoption = swap.bind(null, 'repository', 'direct')
  return channels
}

async function exported(t, controller = false, config = {}, base = fs.mkdtempSync(path.join(scratch().temp, 'received-'))) {
  if (path.dirname(base) !== scratch().temp || !/^received-[a-zA-Z0-9]{6}$/.test(path.basename(base)) ||
      fs.realpathSync(base) !== base || fs.readdirSync(base).length) throw new Error('Expected an empty fixture')
  const channels = testChannels()
  const home = { game: { id: 'example.bench' }, profiles: [], media: new Map() }
  let storage, library, profiles
  function reopen() {
    storage?.close()
    storage = openStorage(base)
    profiles = new ProfileCatalog(storage, [])
    Object.assign(home, profiles.refresh())
    library = new GameLibrary(path.join(base, 'app'), host().id, storage, home)
    library.channels = channels
  }
  reopen()
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  })
  const api = source({ controller, manifest: controller
    ? Buffer.from(mapping.toString().replace('</controller>', extra + '</controller>'))
    : game('1.0', 'example.one', extra), ...config })
  const bytes = Buffer.from(xml().toString().replace('Test Game', 'Game')
    .replaceAll('cartridge', controller ? 'controller' : 'cartridge')
    .replace('example.one', api.spec.expectedID))
  const shop = catalog(bytes)
  const revision = { ...previous.revision, commit: 'c'.repeat(40), version: shop.version,
    manifest: createHash('sha256').update(bytes).digest('hex') }
  const request = async () => {
    const plan = await inspectPackage(api.spec, api)
    return { event: { revision, listing: shop.entries[0].id, bytes, release: plan.release, hostVersion: '0.0.0' },
      download: await receivePackage(api.spec, plan, api) }
  }
  const { event, download } = await request()
  const identity = event.release
  const root = controller ? storage.controllerFolder() : storage.cartridgeFolder()
  const target = path.join(root, controller ? identity.title : identity.id)
  const file = path.join(target, controller ? 'Controller.xml' : 'cartridge.xml')
  const stop = new AbortController()
  return { channels, api, home, base, root, target, file, event, download, request, stop,
    get library() { return library }, get storage() { return storage }, get profiles() { return profiles },
    reopen,
    install(options = {}, received = download, evidence = event) {
      return activateExport(received, evidence, { library, catalog: profiles, signal: stop.signal,
        active: () => true, verify: async () => true, confirm: () => true, ...options })
    } }
}

module.exports = { exported, testChannels }
