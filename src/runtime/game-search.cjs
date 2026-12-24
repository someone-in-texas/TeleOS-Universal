'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { local, directory, info, readDirect, separateProject } = require('../packages/files.cjs')
const { declaration } = require('../packages/cartridge.cjs')
const { gameFolderName, candidates } = require('../packages/project.cjs')

const origins = new WeakMap()
const manifest = 'cartridge.xml'
const maximum = 8 * 1024 ** 2

function page(folder, name) {
  const file = local(path.join(folder, name))
  check(file.isFile() && file.nlink === 1n && file.size > 0n && file.size <= 128n * 1024n ** 2n)
}

// Read only declarations and check that the referenced pages exist. No
// artwork, JavaScript or game session is needed to populate the chooser.
class GameSearch {
  constructor(root, occupied = []) {
    this.root = root
    this.identity = directory(root)
    this.ids = new Set(occupied)
    this.remaining = 32 * 1024 ** 2
  }

  inspect(folder) {
    const { root, identity } = this
    directory(root, identity)
    if (root !== folder) {
      check(path.dirname(folder) === root && gameFolderName(path.basename(folder)) &&
        !info(path.join(root, manifest)))
    }
    const source = directory(folder)
    const bytes = readDirect(path.join(folder, manifest), Math.min(maximum, this.remaining))
    this.remaining -= bytes.length
    const game = declaration(bytes)
    const { id, title, version } = game.info
    check(game.network === 'offline' && !this.ids.has(id))
    page(folder, game.prefix + game.entry)
    if (game.log) page(folder, game.prefix + game.log)
    directory(folder, source)
    directory(root, identity)
    this.ids.add(id)
    const item = Object.freeze({ id, title, version })
    origins.set(item, { root, identity, folder, source, digest: game.manifest })
    return item
  }
}

function selectedFolder(root, library) {
  separateProject(root, library)
  const search = new GameSearch(root)
  const folders = candidates(root)
  const choices = []
  let skipped = 0
  for (const folder of folders) {
    try { choices.push(search.inspect(folder)) } catch { skipped++ }
  }
  directory(root, search.identity)
  return { choices: Object.freeze(choices), skipped, direct: folders[0] === root }
}

// A menu selection is only an invitation to inspect the project. Recheck
// its origin and the displayed declaration before starting the full review.
function locate(item, reviewed) {
  const original = origins.get(item)
  check(original)
  const { root, identity, folder, source, digest } = original
  check(reviewed === undefined || reviewed === digest)
  directory(root, identity)
  if (root !== folder) check(!info(path.join(root, manifest)))
  directory(folder, source)
  const bytes = readDirect(path.join(folder, manifest), maximum)
  check(createHash('sha256').update(bytes).digest('hex') === digest)
  directory(folder, source)
  directory(root, identity)
  return folder
}

module.exports = { GameSearch, selectedFolder, locate }
