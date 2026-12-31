'use strict'
const { catalog } = require('./catalog.cjs')
const moves = require('./source-moves.cjs')
const { readGame, gameListing } = require('./cartridge.cjs')
const { personalProfile } = require('../input/manifest.cjs')
const { artInfo } = require('./art.cjs')
const { musicInfo } = require('./music.cjs')
const { check } = require('./xml.cjs')

const MiB = 1024 ** 2

// The source is a map or an explicitly bounded file reader. Only follow
// author-declared resources. No repository, preview URL or script is opened.
function readShop(files, { page, omitTheme = false } = {}) {
  let remaining = 512 * MiB
  function read(name, max) {
    const limit = Math.min(max, remaining)
    const bytes = files.get(name, limit)
    check(Buffer.isBuffer(bytes) && bytes.length && bytes.length <= limit, 'Missing or oversized shop file')
    remaining -= bytes.length
    return bytes
  }
  const shop = catalog(read('TeleOS-Shop.xml', 256 * 1024))
  const usage = { media: 0, pixels: 0, manifests: 0 }
  const images = new Map(), ids = new Set()
  function charge(size, pixels) {
    usage.media += size
    usage.pixels += pixels
    check(usage.media <= 32 * MiB && usage.pixels <= 80000000, 'Shop media budget exceeded')
  }
  function image(name, icon) {
    if (!name && !icon) return
    if (images.has(name)) {
      const prior = images.get(name)
      check(!icon || prior.bytes.equals(icon.bytes), 'Changed package cover')
      return prior
    }
    const bytes = icon?.bytes || read(name, Math.min(4 * MiB, 32 * MiB - usage.media))
    const { width, height, format } = icon ?? artInfo(bytes, name)
    charge(bytes.length, width * height)
    const result = { bytes, width, height, format }
    if (name) images.set(name, result)
    return result
  }
  function music(name) {
    if (!name) return
    const bytes = read(name, Math.min(12 * MiB, 32 * MiB - usage.media))
    const audio = musicInfo(bytes, name)
    charge(bytes.length, 0)
    return { ...audio, bytes }
  }
  const { background, logo, music: track, accentColor, textColor } = omitTheme ? {} : shop.theme
  const art = { background: image(background), logo: image(logo), music: music(track), accentColor, textColor }
  const pictures = (frames = [], prefix = '') => frames.map(({ src, caption }) => ({ image: image(prefix + src), caption }))

  function local(entry) {
    const prefix = entry.folder + '/'
    const game = entry.kind === 'game'
    const file = game ? 'cartridge.xml' : 'Controller.xml'
    const bytes = read(prefix + file, Math.min(game ? 8 * MiB : 65536, 16 * MiB - usage.manifests))
    usage.manifests += bytes.length
    const folder = {
      has(name) { return files.has?.(prefix + name) },
      get(name, max = 128 * MiB) { return name === file ? bytes : read(prefix + name, max) }
    }
    const item = !game ? personalProfile(bytes)
      : page ? gameListing(folder, name => page(prefix + name)) : readGame(folder, { shop: true })
    check(!entry.expectedID || entry.expectedID === item.id, 'The local package ID differs from the listing')
    const { id, manifest, minimum, listing, repository } = item
    const { developer, description, requirements, minimumAge, details, screenshots } = listing || {}
    const info = game ? item.info : { id, developer, description, title: item.name, version: item.version }
    const basic = item.icon && image(item.icon.src && prefix + item.icon.src, item.icon)
    const cover = listing?.icon ? image(prefix + listing.icon) : basic
    return { id, info, manifest, minimum, repository, requirements, minimumAge, details,
      network: item.network ?? 'offline', playersDeclared: item.playersDeclared ?? false,
      policy: game ? item.policy : item.updatePolicy, driver: item.driver, cover, pictures: pictures(screenshots, prefix) }
  }

  const entries = shop.entries.map(entry => {
    const fallback = image(entry.cover?.src)
    const frames = entry.screenshots?.source === 'shop' ? pictures(entry.screenshots.frames) : undefined
    const pkg = entry.folder ? local(entry) : undefined
    const packageID = pkg?.id ?? entry.expectedID
    if (packageID) {
      check(!ids.has(packageID), 'Conflicting package IDs')
      ids.add(packageID)
    }
    return { ...entry, packageID, package: pkg,
      title: pkg?.info.title ?? entry.label ?? entry.expectedID ?? entry.repository,
      summary: entry.description ?? pkg?.info.description ?? entry.note,
      genre: entry.genre ?? pkg?.info.genre,
      artwork: entry.cover?.mode === 'override' ? fallback : pkg?.cover ?? fallback,
      pictures: frames ?? pkg?.pictures ?? [] }
  })
  if (files instanceof Map) {
    for (const name of files.keys()) {
      check(name.toLowerCase() !== moves.filename.toLowerCase() || name === moves.filename,
        'Use the exact filename ' + moves.filename)
    }
  }
  if (files.has?.(moves.filename)) {
    shop.moves = moves.readMoves(read(moves.filename, moves.limit), shop.id, entries)
  }
  return { ...shop, art, usage, entries }
}

module.exports = { readShop }
