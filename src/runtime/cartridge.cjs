'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { relative, grant } = require('./assets.cjs')
const { Profiles } = require('../input/profiles.cjs')
const { artInfo } = require('../packages/art.cjs')
const { presentShop, orbitShop } = require('./shops.cjs')
const { track } = require('./game-files.cjs')
const { matchesBuild } = require('../host/portable.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function check(condition) {
  if (!condition) throw new Error('The reviewed cartridge payload is missing or has changed')
}

// Check every ancestor and exact spelling on case-insensitive systems too.
// Hash the bytes that will serve the request. No file is reopened by URL.
function readFile(root, name, expected, max = 128 * 1024 ** 2) {
  check(relative(name) && fs.realpathSync(root) === root)
  let file = root
  for (const item of name.split('/')) {
    check(fs.readdirSync(file).includes(item))
    file = path.join(file, item)
    check(!fs.lstatSync(file).isSymbolicLink() && fs.realpathSync(file) === file)
  }
  const stat = fs.lstatSync(file)
  check(stat.isFile() && stat.nlink === 1 && stat.size <= max)
  const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const opened = fs.fstatSync(handle)
    check(opened.isFile() && opened.dev === stat.dev && opened.ino === stat.ino &&
          opened.size === stat.size && opened.nlink === 1)
    const bytes = Buffer.allocUnsafe(stat.size)
    let count = 0
    while (count < bytes.length) {
      const read = fs.readSync(handle, bytes, count, bytes.length - count, count)
      check(read > 0)
      count += read
    }
    check(fs.fstatSync(handle).size === count && hash(bytes) === expected)
    return bytes
  } finally {
    fs.closeSync(handle)
  }
}

function capture(root, game) {
  check(/^[a-z][a-z0-9.-]{0,119}$/.test(game.id) && /^Cartridges\/[^/]+$/.test(game.directory) &&
    (game.root === game.directory || game.root.startsWith(game.directory + '/')))
  readFile(root, game.directory + '/cartridge.xml', game.manifest, 8 * 1024 ** 2)
  const assets = new Map()
  let budget = 512 * 1024 ** 2
  for (const [name, digest] of Object.entries(game.assets)) {
    check(relative(name))
    const data = readFile(root, game.root + '/' + name, digest, Math.min(budget, 128 * 1024 ** 2))
    budget -= data.length
    assets.set(name, data)
  }
  check(assets.has(game.entry) && (!game.log || (game.entry !== game.log && assets.has(game.log))))
  return grant(game, assets)
}

function readCatalog(appDir, target) {
  const folder = path.dirname(appDir)
  check(path.basename(appDir) === 'app' && fs.realpathSync(folder) === folder)
  const buildFile = path.join(folder, 'build.json')
  const stat = fs.lstatSync(buildFile)
  check(stat.isFile() && stat.nlink === 1 && stat.size <= 2 * 1024 ** 2)
  const bytes = fs.readFileSync(buildFile)
  const digest = hash(bytes)
  check(matchesBuild(folder, target, digest))
  const build = JSON.parse(bytes)
  check(build.format === 1 && build.target.id === target)
  const catalog = JSON.parse(readFile(folder, 'app/catalog.json', build.files['app/catalog.json'], 2 * 1024 ** 2))
  check(catalog.format === 1 && catalog.games.length === 1 && catalog.bundle === build.files['resources/manifest.json'])
  const root = path.join(folder, 'resources')
  const bundle = JSON.parse(readFile(root, 'manifest.json', catalog.bundle, 2 * 1024 ** 2))
  const [game] = catalog.games
  check(bundle.resources.some(item => item.kind === 'cartridge' && item.id === game.id &&
    item.version === game.version && item.destination === game.directory))
  check(bundle.files[game.directory + '/cartridge.xml'] === game.manifest)
  for (const [name, digest] of Object.entries(game.assets)) {
    check(bundle.files[game.root + '/' + name] === digest)
  }
  return { folder, build, root, bundle, game, catalog, buildID: digest.slice(0, 16) }
}

function shopFiles(root, bundle, base) {
  return {
    get(name, limit) {
      const file = base + '/' + name
      check(Object.hasOwn(bundle.files, file))
      return readFile(root, file, bundle.files[file], limit)
    }
  }
}

function bundledShop(appDir, target, id) {
  const { root, bundle } = readCatalog(appDir, target)
  const resource = bundle.resources.find(item => item.kind === 'shop' && item.id === id)
  if (resource) return shopFiles(root, bundle, resource.destination)
}

function openHome(appDir, target) {
  const { folder, build, root, bundle, game, catalog, buildID } = readCatalog(appDir, target)
  const media = new Map()
  const { id, title, developer, description, controls, updated, genre, version, minPlayers, maxPlayers } = game
  let cover = null
  if (game.icon && /\.(?:jpe?g|png|webp)$/i.test(game.icon)) {
    const name = game.directory + '/' + game.icon
    cover = 'cover.' + game.icon.split('.').pop().toLowerCase()
    const bytes = readFile(root, name, bundle.files[name], 5 * 1024 ** 2)
    artInfo(bytes, name, false)
    media.set(cover, bytes)
  }
  for (const [name, digest] of Object.entries(build.files)) {
    if (!name.startsWith('presentation/')) continue
    const bytes = readFile(folder, name, digest, 8 * 1024 ** 2)
    if (/^presentation\/Resources\/(?:Mark\.png|Twilight\.png|Audio\/[A-Za-z]+\.m4a)$/.test(name)) {
      media.set(name.slice('presentation/Resources/'.length), bytes)
    }
  }
  const manifestPath = (entry, kind, name) => {
    const item = bundle.resources.find(item => item.kind === kind && item.id === entry.id &&
      item.version === entry.version)
    check(item)
    const file = item.destination + '/' + name
    check(bundle.files[file] === entry.manifest)
    readFile(root, file, entry.manifest, 256 * 1024)
    return item.destination
  }
  const profiles = catalog.profiles.map(profile => {
    manifestPath(profile, 'controller', 'Controller.xml')
    return Object.freeze({ ...profile, bundled: true })
  }).sort((a, b) => a.name.localeCompare(b.name))
  const shops = catalog.shops.map(shop => {
    const base = manifestPath(shop, 'shop', 'TeleOS-Shop.xml')
    const result = presentShop(shopFiles(root, bundle, base), media)
    check(result.id === shop.id && result.version === shop.version && result.manifest === shop.manifest)
    return result
  })
  const extra = orbitShop(appDir, build, media)
  if (extra) shops.push(extra)
  check(relative(game.directory) && relative(game.root) && relative(game.entry))
  const selected = Object.freeze({ id, title, developer, description, controls, updated, genre, version, minPlayers,
    maxPlayers, cover, hasLog: !!game.log, entryHash: game.assets[game.entry] })
  return {
    media, profiles, inputProfiles: new Profiles(profiles), shops, buildID,
    game: track(selected, path.join(root, game.directory, 'cartridge.xml'), path.join(root, game.root, game.entry))
  }
}

function openCartridge(appDir, target) {
  const { root, game } = readCatalog(appDir, target)
  const access = capture(root, game)
  const { id, title, version, maxPlayers, minPlayers, managed, rawHoripad, viewportWidth, panel, windowedOnly } = game
  return Object.freeze({
    access,
    metadata: Object.freeze({ id, title, version, maxPlayers, minPlayers, managed,
      rawHoripad, viewportWidth, panel, windowedOnly })
  })
}

function bundledManifest(appDir, target, id) {
  const { root, game } = readCatalog(appDir, target)
  check(game.id === id && /^Cartridges\/[^/]+$/.test(game.directory))
  const name = game.directory + '/cartridge.xml'
  readFile(root, name, game.manifest, 8 * 1024 ** 2)
  return path.join(root, name)
}

module.exports = { capture, openCartridge, openHome, bundledManifest, bundledShop }
