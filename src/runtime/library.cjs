'use strict'
const path = require('node:path')
const { check, parse } = require('../packages/xml.cjs')
const { info, directory, folders, readDirect, readLocked, portable } = require('../packages/files.cjs')
const { readGame } = require('../packages/cartridge.cjs')
const { reviewedGame } = require('./package.cjs')
const { openCartridge, bundledManifest } = require('./cartridge.cjs')
const { LocalGames, details } = require('./local-games.cjs')
const { GameCopies, records } = require('./game-copies.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { track, changed } = require('./game-files.cjs')
const { orbitRoot, orbitID } = require('./shops.cjs')
const orbit = require('../../reference/mac/orbit.json')

const relayID = orbitID + '.relay'
const relayPrefix = orbitRoot + 'packages/Orbit Relay/'
const gameLock = Object.freeze(Object.fromEntries(Object.entries(orbit.files)
  .filter(([file]) => file.startsWith(relayPrefix) || ['LICENSE', 'NOTICE'].includes(file))
  .map(([file, digest]) => [file.startsWith(relayPrefix) ? file.slice(relayPrefix.length) : file, digest])))

// Probe declared IDs in the two owned library folders. Never start a game
// to test for conflicts. A new package cannot shadow either package kind.
function unused(storage, home, id, reviewingLocal = false) {
  const games = home.games || [home.game]
  if (records(storage).has(id) || receipts(storage).has(id)) return false
  if (home.profiles.some(item => item.id === id) ||
      games.some(item => item.id === id && (!reviewingLocal || !item.external))) return false
  if (!reviewingLocal && storage.values.localGames &&
      new LocalGames(storage).records().some(item => item.id === id)) return false
  return noOtherCopy(storage, id)
}

function noOtherCopy(storage, id, original) {
  let budget = 32 * 1024 ** 2
  for (const [root, name, max] of [[storage.cartridgeFolder(), 'cartridge.xml', 8 * 1024 ** 2],
    [storage.controllerFolder(), 'Controller.xml', 65536]]) {
    if (info(path.join(root, name))) return false
    for (const folder of folders(root)) {
      if (!portable(folder)) return false
      const parent = path.join(root, folder)
      if (parent === original) continue
      if (original && parent.normalize().toLowerCase() === original.normalize().toLowerCase()) return false
      directory(parent)
      const file = path.join(parent, name)
      if (!info(file)) continue
      const bytes = readDirect(file, Math.min(max, budget))
      budget -= bytes.length
      let doc
      try { doc = parse(bytes, max) } catch { continue }
      if (doc.attrs.id?.trim() === id) return false
    }
  }
  return true
}

function gameBytes(root) {
  return readLocked(path.join(root, relayID), gameLock)
}

function installedInfo(root, media) {
  const game = readGame(gameBytes(root))
  check(game.id === relayID && game.network === 'offline' && game.manifest === gameLock['cartridge.xml'])
  const cover = 'shop/' + gameLock[game.icon.src] + '.' + game.icon.format
  media.set(cover, game.icon.bytes)
  return track(Object.freeze({ ...game.info, cover }),
    path.join(root, relayID, 'cartridge.xml'), path.join(root, relayID, game.prefix + game.entry))
}

// Read verified personal copies, the selected build and then explicitly
// registered folders. Discovery alone never expands execution authority.
class GameLibrary {
  constructor(appDir, target, storage, home) {
    this.appDir = appDir
    this.target = target
    this.storage = storage
    this.home = home
    this.bundled = home.game
    this.local = new LocalGames(storage)
    this.copies = new GameCopies(storage)
    this.refresh()
  }

  refresh(running) {
    const games = [], issues = []
    let installed = new Map()
    try { installed = this.copies.records() } catch {
      issues.push('Check the saved game receipts. Existing copies are unchanged.')
    }
    try {
      const root = this.storage.cartridgeFolder()
      const names = folders(root)
      for (const name of names) {
        if (installed.has(name) && name !== relayID) {
          const record = installed.get(name)
          installed.delete(name)
          if (this.bundled.id === name) continue
          try {
            check(!this.home.profiles.some(profile => profile.id === name))
            games.push(details(this.copies.verified(record), this.home.media, false))
          } catch {
            issues.push('A local shop game changed, is incomplete or has an ID conflict.')
          }
          continue
        }
        if (name !== relayID || this.bundled.id === relayID) {
          issues.push('Unrecognized game folder. Only reviewed offline games can run.')
          continue
        }
        try {
          games.push(installedInfo(root, this.home.media))
        } catch {
          issues.push('Orbit Relay is incomplete or changed. The original folder was preserved.')
        }
      }
    } catch {
      issues.push('MyCartridges is unavailable. Check the folder and its size.')
    }
    if (installed.size) issues.push('A game with a saved installation receipt is missing.')
    games.push(this.bundled)
    this.home.missingGames = this.local.refresh(games, this.home.profiles, this.home.media, issues, running)
    // A suspended document survives removal of its files. It must remain
    // reachable for Resume until the player explicitly closes it.
    this.retained = running && !games.some(game => game.id === running.id)
    if (this.retained) games.push(running)
    this.home.games = games
    this.home.gameIssues = issues
    this.home.game = games.find(g => g.id === this.home.game.id) || this.bundled
  }

  checkForChanges(running) {
    const changes = this.home.games.filter(changed)
    if (!changes.length) return false
    this.refresh(running)
    if (changes.includes(this.bundled)) {
      try { this.open(this.bundled.id) } catch {
        this.home.gameIssues.unshift('The bundled game changed. Rebuild before playing.')
      }
    }
    return true
  }

  manifest(id) {
    const selected = this.home.games.find(game => game.id === id)
    check(selected)
    if (id === this.bundled.id) return bundledManifest(this.appDir, this.target, id)
    if (selected.external) {
      const file = path.join(this.local.folder(id), 'cartridge.xml')
      readDirect(file, 8 * 1024 ** 2)
      return file
    }
    if (id !== relayID) return this.copies.manifest(this.copies.records().get(id))
    const root = this.storage.cartridgeFolder()
    gameBytes(root)
    return path.join(root, relayID, 'cartridge.xml')
  }

  open(id) {
    const selected = this.home.games.find(game => game.id === id)
    check(selected, 'Game unavailable')
    if (id === this.bundled.id) {
      const cartridge = openCartridge(this.appDir, this.target)
      check(cartridge.metadata.id === id, 'Cartridge identity changed')
      return cartridge
    }
    if (selected.external) return this.local.open(id)
    if (id !== relayID) return this.copies.open(id)
    const cartridge = reviewedGame(gameBytes(this.storage.cartridgeFolder()))
    check(cartridge.metadata.id === id)
    return cartridge
  }
}

module.exports = { GameLibrary, unused, noOtherCopy, relayID, relayPrefix, gameLock }
