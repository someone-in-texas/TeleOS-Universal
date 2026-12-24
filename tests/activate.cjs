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

async function exported(t, controller = false, config = {}) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'received-'))
  const inode = dir => fs.statSync(dir, { bigint: true }).ino
  const marked = new Map()
  const channels = {
    mark(dir, channel = 'pinned') {
      if (fs.readdirSync(dir).length) throw new Error('Not empty')
      marked.set(inode(dir), channel)
    },
    read(dir) { return marked.get(inode(dir)) ?? 'direct' },
    // Test directories only. The real host uses its native exchange helper.
    exchange(live, backup, before, after) {
      if (inode(live) !== before.ino || inode(backup) !== after.ino ||
          channels.read(live) === 'direct' || channels.read(live) !== channels.read(backup)) throw new Error('Changed')
      const held = path.join(path.dirname(backup), '.previous')
      fs.renameSync(live, held)
      fs.renameSync(backup, live)
      fs.renameSync(held, backup)
    }
  }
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
    fs.rmSync(base, { recursive: true, force: true })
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

module.exports = { exported }
