'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { check, plain } = require('../packages/xml.cjs')
const { directory, readDirect, separateProject } = require('../packages/files.cjs')
const { project, projectFolder } = require('../packages/project.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { installed } = require('../packages/installed.cjs')
const { reviewedGame } = require('./package.cjs')
const { track } = require('./game-files.cjs')
const { locate } = require('./game-search.cjs')

// The same ID addresses the same save origin. A selected local copy
// cannot impersonate a built-in game from another development profile.
const reserved = new Map([
  ['example.bench', 'dce41f3d7a419e852de62befdeb01689f701f710173d60ad397ee651ea92c236'],
  ['teleos.comet-run', '8136d725adf500bb62ac7e43aeb06589e64650e9d5cfa28b6aca169508b2554e'],
  ['local.orbit-arcade.relay', '8b6e3fd13b8b50131614fa48dd1074f0345d47e99e440c6bbd09b8780d4d3ec7']
])
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const fold = value => value.normalize().toLowerCase()
const maximum = 64

function readRecords(storage, library) {
  const raw = storage.values.localGames
  if (raw === undefined) return []
  check(raw?.version === 1 && Array.isArray(raw.entries) && raw.entries.length <= maximum)
  const ids = new Set(), roots = new Set()
  for (const entry of raw.entries) {
    check(entry && gameID(entry.id) && !ids.has(entry.id) && digest(entry.fingerprint) &&
      digest(entry.manifest) && Object.keys(entry).length === 5)
    plain(entry.title, 80)
    separateProject(entry.folder, library)
    check(!roots.has(fold(entry.folder)))
    ids.add(entry.id)
    roots.add(fold(entry.folder))
  }
  return raw.entries
}

function registration(snapshot) {
  const { game, folder, fingerprint } = snapshot
  const { id, info: { title } } = game
  check(game.network === 'offline', 'Only offline games can run here')
  if (reserved.has(id) || id.startsWith('teleos.')) {
    check(reserved.get(id) === fingerprint, 'This game ID belongs to a different reviewed package')
  }
  return { id, title, folder, fingerprint, manifest: game.manifest }
}

function verified(record) {
  const xml = readDirect(path.join(record.folder, 'cartridge.xml'), 8 * 1024 ** 2)
  check(createHash('sha256').update(xml).digest('hex') === record.manifest)
  const snapshot = project(record.folder)
  check(isDeepStrictEqual(record, registration(snapshot)), 'Review this game again')
  return snapshot
}

function details({ game, folder }, media, external = true) {
  let cover = null
  if (game.icon) {
    const id = createHash('sha256').update(game.icon.bytes).digest('hex')
    cover = 'game/' + id + '.' + game.icon.format
    media.set(cover, game.icon.bytes)
  }
  const view = installed(Object.freeze({ ...game.info, external, cover }), folder, game)
  return track(view,
    path.join(folder, 'cartridge.xml'), path.join(folder, game.prefix + game.entry))
}

// Paths and the pending approval stay exclusively in the main process.
// Changes to the source, the original registration or its eligibility
// after preview invalidate the decision before anything is saved.
class LocalGames {
  #pending

  constructor(storage) {
    this.storage = storage
  }

  get library() { return path.dirname(this.storage.cartridgeFolder()) }
  records() { return this.storage.values.localGames === undefined ? [] : readRecords(this.storage, this.library) }

  store(entries) {
    const prior = this.storage.values.localGames
    this.storage.values.localGames = { version: 1, entries }
    try {
      this.records()
      this.storage.write()
    } catch (error) {
      if (prior === undefined) delete this.storage.values.localGames
      else this.storage.values.localGames = prior
      throw error
    }
  }

  cancel() { this.#pending = undefined }

  preview(value, choice) {
    this.cancel()
    const folder = projectFolder(value)
    separateProject(folder, this.library)
    const identity = directory(folder)
    const snapshot = project(folder)
    const record = registration(snapshot)
    if (choice) check(locate(choice, record.manifest) === folder)
    const records = this.records()
    const old = records.find(item => item.id === record.id)
    check(!old || old.folder === folder, 'Remove the other reference before changing folders')
    check(old || records.length < maximum)
    check(!records.some(item => item.id !== record.id && fold(item.folder) === fold(folder)))
    const { info, minimum } = snapshot.game
    const review = Object.freeze({ id: info.id, title: info.title, version: info.version, developer: info.developer,
      fingerprint: record.fingerprint, files: snapshot.files.size, bytes: snapshot.total, minimum,
      replacing: !!old, played: Object.hasOwn(this.storage.values.records || {}, record.id) })
    this.#pending = { record, review, identity, choice, before: structuredClone(records) }
    return review
  }

  approve(review, valid) {
    const pending = this.#pending
    this.cancel()
    check(pending && pending.review === review && valid() === true, 'Review this game again')
    const { record, before, identity, choice } = pending
    directory(record.folder, identity)
    verified(record)
    directory(record.folder, identity)
    if (choice) check(locate(choice, record.manifest) === record.folder)
    check(isDeepStrictEqual(before, this.records()) && valid() === true)
    this.store([...before.filter(item => item.id !== record.id), record])
  }

  forget(id) {
    this.cancel()
    const records = this.records()
    check(records.some(item => item.id === id))
    this.store(records.filter(item => item.id !== id))
  }

  folder(id) {
    const record = this.records().find(item => item.id === id)
    check(record)
    directory(record.folder)
    return record.folder
  }

  refresh(games, profiles, media, issues, running) {
    const old = new Set([...media.keys()].filter(name => name.startsWith('game/')))
    if (running) old.delete(running.cover)
    for (const game of games) old.delete(game.cover)
    const missing = []
    try {
      for (const record of this.records()) {
        const { id, title } = record
        if (games.some(item => item.id === id) || profiles.some(item => item.id === id)) {
          issues.push(title + ' already uses this ID in another package.')
          missing.push({ id, title, reason: 'ID in use' })
          continue
        }
        try {
          const game = details(verified(record), media)
          old.delete(game.cover)
          games.push(game)
        } catch {
          issues.push(title + ' changed or is unavailable. Review its folder in Add Game.')
          missing.push({ id, title, reason: 'Review folder' })
        }
      }
    } catch {
      issues.push('Saved game references are unavailable. Existing data was preserved.')
    }
    for (const name of old) media.delete(name)
    return missing
  }

  open(id) {
    const record = this.records().find(item => item.id === id)
    check(record)
    return reviewedGame(verified(record).files)
  }
}

module.exports = { LocalGames, registration, details }
