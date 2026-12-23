'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { relative, grant } = require('./assets.cjs')
const { Profiles } = require('../input/profiles.cjs')
const { artInfo } = require('../packages/art.cjs')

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
  check(path.basename(folder) === target + '-' + hash(bytes).slice(0, 16))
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
  return { folder, build, root, bundle, game, catalog }
}

function openHome(appDir, target) {
  const { folder, build, root, bundle, game, catalog } = readCatalog(appDir, target)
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
  const shops = catalog.shops.map((shop, index) => {
    const base = manifestPath(shop, 'shop', 'TeleOS-Shop.xml')
    const seen = new Map()
    let pixels = 0, size = 0
    const asset = value => {
      if (!value) return null
      if (seen.has(value)) return seen.get(value)
      check(relative(value) && /\.(?:jpe?g|webp|png|mp3|m4a)$/i.test(value))
      const source = base + '/' + value
      // A catalog can replace audio without renaming its file. Use the
      // verified bytes for track identity across shops and revisions.
      const audio = /\.(?:mp3|m4a)$/i.test(value)
      const bytes = readFile(root, source, bundle.files[source], (audio ? 12 : 4) * 1024 ** 2)
      size += bytes.length
      if (!audio) {
        const { width, height } = artInfo(bytes, value)
        pixels += width * height
      }
      check(size <= 32 * 1024 ** 2 && pixels <= 80000000)
      const key = audio ? 'music/' + hash(bytes) + path.extname(value).toLowerCase()
        : 'shop-' + index + '/' + value
      seen.set(value, key)
      media.set(key, bytes)
      return key
    }
    const { id, name, publisher, description, shelves, version } = shop
    const art = Object.fromEntries(Object.entries(shop.art).map(([k, v]) => [k, asset(v)]))
    const items = Object.fromEntries(Object.entries(shop.items).map(([id, item]) =>
      [id, { ...item, cover: asset(item.cover), screenshots: (item.screenshots || []).map(shot =>
        ({ caption: shot.caption, src: asset(shot.src) })) }]))
    return { id, name, publisher, description, version, art, shelves, items }
  })
  return {
    media, profiles, inputProfiles: new Profiles(profiles), shops,
    game: Object.freeze({ id, title, developer, description, controls, updated, genre, version, minPlayers,
      maxPlayers, cover, hasLog: !!game.log, entryHash: game.assets[game.entry] })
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

module.exports = { capture, openCartridge, openHome }
