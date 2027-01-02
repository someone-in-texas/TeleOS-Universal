'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { relative, grant } = require('./assets.cjs')
const { declaration, entryDigestLimit, migrationFile, saveContract } = require('../packages/cartridge.cjs')
const { pathOrder } = require('../packages/files.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { minimumVersion, parse } = require('../packages/xml.cjs')
const { version } = require('../../package.json')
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

function compatible(minimum) {
  if (minimum && compareVersions(version, minimum) < 0) throw new Error('Requires TeleOS ' + minimum)
}

function starter(game) {
  return game.id === 'teleos.comet-run' && game.directory === 'Starter/CometRun'
}

function verifyGame(root, game, preview) {
  check(/^[a-z][a-z0-9.-]{0,119}$/.test(game.id) && (starter(game) || /^Cartridges\/[^/]+$/.test(game.directory)) &&
    (game.root === game.directory || game.root.startsWith(game.directory + '/')))
  const xml = readFile(root, game.directory + '/cartridge.xml', game.manifest, 8 * 1024 ** 2)
  const pkg = declaration(xml)
  const migrate = Object.hasOwn(game.assets, migrationFile)
  check(pkg.portable || !migrate)
  if (pkg.portable) {
    const name = pkg.portable.path
    check(Object.hasOwn(game.assets, name))
    const rules = readFile(root, game.root + '/' + name, game.assets[name], 131072)
    const sources = migrate ? readFile(root, game.root + '/' + migrationFile, game.assets[migrationFile], 32768) : undefined
    game.saves = saveContract(pkg,rules,sources)
  }
  if (!preview) return
  compatible(pkg.minimum)
  check(pkg.network === 'offline' && pkg.entry === game.entry && (pkg.log ?? null) === game.log &&
    (pkg.icon?.src ?? null) === game.icon && game.directory + '/' + pkg.prefix === game.root + '/' &&
    Object.entries(pkg.metadata).every(([key, value]) => (value ?? null) === game[key]))
}

function capture(root, game, preview) {
  verifyGame(root, game, preview)
  const assets = new Map()
  let budget = 512 * 1024 ** 2
  for (const [name, digest] of Object.entries(game.assets)) {
    check(relative(name))
    const data = readFile(root, game.root + '/' + name, digest, Math.min(budget, 128 * 1024 ** 2))
    budget -= data.length
    assets.set(name, data)
  }
  check(assets.get(game.entry)?.length === game.entryBytes && game.entryBytes > 0 &&
    (!game.log || (game.entry !== game.log && assets.has(game.log))))
  return grant(game, assets)
}

function readBuild(appDir, target) {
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
  if (Object.hasOwn(build, 'profilePreview')) {
    check(typeof build.profilePreview === 'string' && /^[0-9a-f]{64}$/.test(build.profilePreview) &&
      build.profilePreview === build.files['resources/manifest.json'])
  }
  return { folder, build, digest }
}

// Storage must be scoped before Chromium opens a persistent partition.
// Derive the scope from the assembled application, never a command line path.
function profileScope(appDir, target) {
  return readBuild(appDir, target).build.profilePreview
}

function readCatalog(appDir, target) {
  const { folder, build, digest } = readBuild(appDir, target)
  const catalog = JSON.parse(readFile(folder, 'app/catalog.json', build.files['app/catalog.json'], 2 * 1024 ** 2))
  check(catalog.format === 1 && Array.isArray(catalog.games) && catalog.bundle === build.files['resources/manifest.json'])
  const root = path.join(folder, 'resources')
  const bundle = JSON.parse(readFile(root, 'manifest.json', catalog.bundle, 2 * 1024 ** 2))
  const games = new Map()
  for (const game of catalog.games) {
    check(!games.has(game.id) && bundle.resources.some(item => item.kind === 'cartridge' && item.id === game.id &&
      item.version === (game.version || 'unversioned') && item.destination === game.directory))
    check(bundle.files[game.directory + '/cartridge.xml'] === game.manifest)
    check(relative(game.directory) && relative(game.root) && relative(game.entry) && Object.hasOwn(game.assets, game.entry))
    check(Number.isSafeInteger(game.entryBytes) && game.entryBytes > 0)
    for (const [name, digest] of Object.entries(game.assets)) {
      check(bundle.files[game.root + '/' + name] === digest)
    }
    games.set(game.id, game)
  }
  check(games.size === bundle.resources.filter(item => item.kind === 'cartridge').length)
  return { folder, build, root, bundle, games, catalog, buildID: digest.slice(0, 16) }
}

function shopFiles(root, bundle, base) {
  return {
    has(name) { return Object.hasOwn(bundle.files, base + '/' + name) },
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

function gameCard(game, index, root, bundle, media) {
  const { id, title, developer, description, controls, updated, genre, version, minPlayers, maxPlayers } = game
  let cover = null
  if (game.icon && /\.(?:jpe?g|png|webp)$/i.test(game.icon)) {
    const name = game.directory + '/' + game.icon
    cover = (index ? 'cover-' + index : 'cover') + '.' + game.icon.split('.').pop().toLowerCase()
    const bytes = readFile(root, name, bundle.files[name], 5 * 1024 ** 2)
    artInfo(bytes, name, false)
    media.set(cover, bytes)
  }
  // Only the unread badge has a size cutoff. Every launch still verifies
  // the complete page against its required asset digest.
  const entryHash = game.entryBytes <= entryDigestLimit ? game.assets[game.entry] : null
  const selected = Object.freeze({ id, title, developer, description, controls, updated, genre, version, minPlayers,
    maxPlayers, cover, hasLog: !!game.log, entryHash })
  return track(selected, path.join(root, game.directory, 'cartridge.xml'), path.join(root, game.root, game.entry))
}

function openHome(appDir, target) {
  const { folder, build, root, bundle, catalog, buildID } = readCatalog(appDir, target)
  const media = new Map()
  const ordered = catalog.games.sort((a, b) => pathOrder(a.directory, b.directory))
  const bundledGames = Object.freeze(ordered.map((game, i) => {
    verifyGame(root, game, build.profilePreview)
    return gameCard(game, i, root, bundle, media)
  }))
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
    const xml = readFile(root, file, entry.manifest, 256 * 1024)
    if (build.profilePreview && kind === 'controller') compatible(minimumVersion(parse(xml, 65536)))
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
  const starterGame = !build.profilePreview && bundle.profile === 'official' && ordered.find(starter)
  const extra = orbitShop(appDir, build, media)
  if (extra) shops.push(extra)
  return {
    media, profiles, inputProfiles: new Profiles(profiles), shops, buildID, profilePreview: build.profilePreview,
    bundledGames, games: [...bundledGames], game: bundledGames[0],
    officialBundle: bundle.profile === 'official' && !build.profilePreview && !extra && media.has('Mark.png'),
    starter: !!starterGame, starterID: starterGame?.id
  }
}

function openCartridge(appDir, target, selected) {
  const { root, games, build } = readCatalog(appDir, target)
  // Only the single-game diagnostics may omit the selection.
  const game = selected === undefined && games.size === 1 ? games.values().next().value : games.get(selected)
  check(game)
  const access = capture(root, game, build.profilePreview)
  const { id, title, version, maxPlayers, minPlayers, managed, rawHoripad, viewportWidth, panel, windowedOnly } = game
  return Object.freeze({
    access,
    ...(game.saves && {saves:game.saves}),
    metadata: Object.freeze({ id, title, version, maxPlayers, minPlayers, managed,
      rawHoripad, viewportWidth, panel, windowedOnly })
  })
}

function bundledManifest(appDir, target, id) {
  const { root, games } = readCatalog(appDir, target)
  const game = games.get(id)
  check(game && (starter(game) || /^Cartridges\/[^/]+$/.test(game.directory)))
  const name = game.directory + '/cartridge.xml'
  readFile(root, name, game.manifest, 8 * 1024 ** 2)
  return path.join(root, name)
}

module.exports = { capture, openCartridge, openHome, bundledManifest, bundledShop, profileScope }
