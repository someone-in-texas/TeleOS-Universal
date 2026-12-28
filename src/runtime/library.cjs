'use strict'
const path = require('node:path')
const { check, parse } = require('../packages/xml.cjs')
const { info, directory, folders, readDirect, readLocked, portable } = require('../packages/files.cjs')
const { readGame, claimedGameID } = require('../packages/cartridge.cjs')
const { gameFolderName } = require('../packages/project.cjs')
const { location } = require('../packages/installed.cjs')
const { reviewedGame } = require('./package.cjs')
const { openCartridge, bundledManifest } = require('./cartridge.cjs')
const { LocalGames, details } = require('./local-games.cjs')
const { GameCopies, records } = require('./game-copies.cjs')
const { GameSearch } = require('./game-search.cjs')
const { personalFolder } = require('./game-grants.cjs')
const comet = require('../packages/comet.cjs')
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
function unused(storage, home, id, reviewingLocal = false, original) {
  const games = home.games || [home.game]
  if (records(storage).has(id) || receipts(storage).has(id)) return false
  if (home.profiles.some(item => item.id === id) ||
      games.some(item => item.id === id && (!reviewingLocal || !item.external))) return false
  if (!reviewingLocal && (storage.values.localGames || storage.values.personalGames) &&
      new LocalGames(storage).records().some(item => item.id === id)) return false
  if (original !== undefined) {
    check(reviewingLocal)
    personalFolder(storage.cartridgeFolder(), original)
    if (original !== storage.cartridgeFolder() && reservedNames(storage).has(fold(path.basename(original)))) return false
  }
  return noOtherCopy(storage, id, original)
}

const fold = name => name.normalize().toLowerCase()

function reservedNames(storage) {
  const names = [relayID, ...records(storage).keys()]
  for (const row of receipts(storage).values()) if (row.kind === 'game') names.push(row.folder)
  return new Set(names.map(fold))
}

function noOtherCopy(storage, id, original) {
  let budget = 32 * 1024 ** 2
  for (const [root, name, max] of [[storage.cartridgeFolder(), 'cartridge.xml', 8 * 1024 ** 2],
    [storage.controllerFolder(), 'Controller.xml', 65536]]) {
    if (root !== original && info(path.join(root, name))) return false
    for (const folder of folders(root)) {
      if (!portable(folder)) return false
      if (name === 'cartridge.xml' && fold(folder) === 'myshops') continue
      const parent = path.join(root, folder)
      if (parent === original) continue
      if (original && fold(parent) === fold(original)) return false
      directory(parent)
      const file = path.join(parent, name)
      if (!info(file)) continue
      const bytes = readDirect(file, Math.min(max, budget))
      budget -= bytes.length
      let owner
      try {
        owner = name === 'cartridge.xml' ? claimedGameID(bytes) : parse(bytes, max).attrs.id
      } catch { continue }
      if (owner?.trim() === id) return false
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
  #included

  constructor(appDir, target, storage, home) {
    this.appDir = appDir
    this.target = target
    this.storage = storage
    this.home = home
    const included = (home.bundledGames ?? (home.game ? [home.game] : []))
      .filter(game => !home.starter || game.id !== comet.id)
    this.#included = new Map(included.map(game => [game.id, game]))
    check(this.#included.size === included.length, 'Repeated bundled game')
    this.local = new LocalGames(storage)
    this.copies = new GameCopies(storage)
    this.refresh()
  }

  // The standard smoke fixtures each have one known starter. Never
  // infer the full set from the currently highlighted card.
  get bundled() {
    return this.home.starter ? this.home.games.find(game => game.id === comet.id) : this.#included.values().next().value
  }
  includesGame(id) { return this.#included.has(id) }

  verifyBundled() {
    for (const id of this.#included.keys()) this.open(id)
  }

  // Never reinterpret an installed package as an unowned drop-in. Reserve
  // both its directory and its ID even if the installed files disappear.
  discover(root, names, issues, allowed) {
    const saved = this.local.records()
    const reserved = reservedNames(this.storage)
    const occupied = new Set([...this.#included.keys(), relayID, ...this.home.profiles.map(p => p.id),
      ...this.copies.records().keys(), ...receipts(this.storage).keys()])
    const search = new GameSearch(root, [...occupied, ...saved.map(entry => entry.id)])
    const found = []
    for (const name of names) {
      if (name && !gameFolderName(name)) continue
      const folder = path.join(root, name)
      const record = saved.find(row => row.folder === folder)
      if (record) {
        if (!reserved.has(fold(name)) && !occupied.has(record.id)) allowed.add(folder)
        continue
      }
      try {
        check(!reserved.has(fold(name)))
        personalFolder(root, folder)
        found.push(search.inspect(folder))
      } catch {
        issues.push('Skipped a game folder with missing files, an ID conflict or an unsupported source.')
      }
    }
    directory(root, search.identity)
    return Object.freeze(found)
  }

  refresh(running) {
    const games = [], issues = []
    const order = new Map(), allowed = new Set()
    let relayRank
    this.home.pendingGames = []
    let installed = new Map()
    try { installed = this.copies.records() } catch {
      issues.push('Check the saved game receipts. Existing copies are unchanged.')
    }
    try {
      const root = this.storage.cartridgeFolder()
      const names = info(path.join(root, 'cartridge.xml')) ? [''] : folders(root)
      const unmanaged = []
      for (const name of names) {
        order.set(path.join(root, name), order.size)
        if (installed.has(name) && name !== relayID) {
          const record = installed.get(name)
          installed.delete(name)
          if (this.includesGame(name)) continue
          try {
            check(!this.home.profiles.some(profile => profile.id === name))
            games.push(details(this.copies.verified(record), this.home.media, false))
          } catch {
            issues.push('A local shop game changed, is incomplete or has an ID conflict.')
          }
          continue
        }
        if (name !== relayID || this.includesGame(relayID)) {
          unmanaged.push(name)
          continue
        }
        try {
          relayRank = order.get(path.join(root, relayID))
          games.push(installedInfo(root, this.home.media))
        } catch {
          issues.push('Orbit Relay is incomplete or changed. The original folder was preserved.')
        }
      }
      if (unmanaged.length) this.home.pendingGames = this.discover(root, unmanaged, issues, allowed)
    } catch {
      allowed.clear()
      issues.push('MyCartridges is unavailable. Check the folder and its size.')
    }
    if (installed.size) issues.push('A game with a saved installation receipt is missing.')
    games.push(...this.#included.values())
    this.home.missingGames = this.local.refresh(games, this.home.profiles, this.home.media, issues, running, allowed)
    if (allowed.size) {
      // Local references are verified together. Restore folder order for
      // personal copies before bundled games and remembered externals.
      const rank = game => {
        if (this.includesGame(game.id)) return order.size
        if (game.id === relayID && !game.external) return relayRank
        return order.get(location(game)?.folder) ?? order.size + 1
      }
      games.sort((a, b) => rank(a) - rank(b))
    }
    // A suspended document survives removal of its files. It must remain
    // reachable for Resume until the player explicitly closes it.
    this.retained = running && !games.some(game => game.id === running.id)
    if (this.retained) games.push(running)
    this.home.games = games
    if (this.home.starterIssue) issues.push(this.home.starterIssue)
    this.home.gameIssues = issues
    this.home.game = games.find(g => g.id === this.home.game?.id) || games[0]
  }

  checkForChanges(running) {
    const changes = this.home.games.filter(changed)
    if (!changes.length) return false
    this.refresh(running)
    for (const game of changes) {
      if (!this.includesGame(game.id)) continue
      try { this.open(game.id) } catch {
        this.home.gameIssues.unshift('The bundled game changed. Rebuild before playing.')
        break
      }
    }
    return true
  }

  manifest(id) {
    const selected = this.home.games.find(game => game.id === id)
    check(selected)
    if (this.includesGame(id)) return bundledManifest(this.appDir, this.target, id)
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
    if (this.includesGame(id)) {
      const cartridge = openCartridge(this.appDir, this.target, id)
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
