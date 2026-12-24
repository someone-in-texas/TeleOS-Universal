'use strict'
const path = require('node:path')
const { check } = require('../packages/xml.cjs')
const { displayText } = require('../packages/characters.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { directory, info, folders, separateProject } = require('../packages/files.cjs')
const { gameFolderName } = require('../packages/project.cjs')

const maximum = 64
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const fold = value => value.normalize().toLowerCase()

// Keep external references in their original format. Inside MyCartridges,
// remember only a single visible child name, or the empty name for a
// direct manifest. Neither book can redirect the other into its namespace.
function relative(root, folder) {
  if (root === folder) return ''
  if (path.dirname(folder) === root) {
    const name = path.basename(folder)
    check(gameFolderName(name) && path.join(root, name) === folder)
    return name
  }
  separateProject(folder, path.dirname(root))
}

function records(storage) {
  const { localGames, personalGames } = storage.values
  if (localGames === undefined && personalGames === undefined) return []
  const root = storage.cartridgeFolder()
  const ids = new Set(), roots = new Set(), result = []
  function read(value, personal) {
    if (value === undefined) return
    check(value?.version === 1 && Array.isArray(value.entries) && Object.keys(value).length === 2 &&
      result.length + value.entries.length <= maximum)
    for (const entry of value.entries) {
      check(entry && gameID(entry.id) && !ids.has(entry.id) && digest(entry.fingerprint) &&
        digest(entry.manifest) && Object.keys(entry).length === 5)
      check(displayText(entry.title, 80))
      if (personal) check(entry.folder === '' || gameFolderName(entry.folder))
      const folder = personal ? path.join(root, entry.folder) : entry.folder
      check(relative(root, folder) === (personal ? entry.folder : undefined) && !roots.has(fold(folder)))
      ids.add(entry.id)
      roots.add(fold(folder))
      result.push({ ...entry, folder })
    }
  }
  read(personalGames, true)
  read(localGames, false)
  return result
}

function store(storage, entries) {
  const root = storage.cartridgeFolder()
  const { values } = storage
  const before = { localGames: values.localGames, personalGames: values.personalGames }
  const personalGames = [], localGames = []
  for (const entry of entries) {
    const folder = relative(root, entry.folder)
    if (folder === undefined) localGames.push(entry)
    else personalGames.push({ ...entry, folder })
  }
  try {
    for (const [key, list] of Object.entries({ localGames, personalGames })) {
      if (list.length || before[key] !== undefined) values[key] = { version: 1, entries: list }
    }
    records(storage)
    storage.write()
  } catch (error) {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete values[key]
      else values[key] = value
    }
    throw error
  }
}

// A collection root must never give one game access to another package.
// Check again on every review and launch. Checkouts remain external only.
function personalFolder(root, folder) {
  const name = relative(root, folder)
  check(name !== undefined)
  directory(folder)
  check(!info(path.join(folder, '.git')) && !info(path.join(folder, 'Controller.xml')) &&
    !info(path.join(folder, 'TeleOS-Shop.xml')))
  if (name) check(!info(path.join(root, 'cartridge.xml')))
  else {
    for (const child of folders(root)) {
      check(gameFolderName(child))
      const subfolder = path.join(root, child)
      directory(subfolder)
      for (const file of ['cartridge.xml', 'Controller.xml', 'TeleOS-Shop.xml', '.git']) {
        check(!info(path.join(subfolder, file)))
      }
    }
  }
}

// Keep the prior external reference outside the list of playable games.
// It can locate the author's original folder, never grant launch rights.
function originals(storage) {
  const saved = storage.values.originalProjects
  if (saved === undefined) return []
  check(saved?.version === 1 && Array.isArray(saved.entries) && saved.entries.length <= 128 &&
    Object.keys(saved).length === 2)
  const ids = new Set()
  for (const entry of saved.entries) {
    check(entry && gameID(entry.id) && !ids.has(entry.id) && digest(entry.manifest) &&
      Object.keys(entry).length === 3)
    separateProject(entry.folder, path.dirname(storage.cartridgeFolder()))
    ids.add(entry.id)
  }
  return saved.entries
}

// The caller commits the changed reference and the installation receipt
// together. Restore both in memory before rolling back a failed link.
function detach(storage, record) {
  const { values } = storage
  const { localGames, originalProjects } = values
  const { id, folder, manifest } = record
  const active = localGames.entries.find(entry => entry.id === id)
  check(active?.folder === folder && active.manifest === manifest && active.fingerprint === record.fingerprint)
  const archived = originals(storage)
  check(archived.length < 128 && !archived.some(entry => entry.id === id))
  values.localGames = { version: 1, entries: localGames.entries.filter(entry => entry.id !== id) }
  values.originalProjects = { version: 1, entries: [...archived, { id, folder, manifest }] }
  return () => {
    values.localGames = localGames
    if (originalProjects === undefined) delete values.originalProjects
    else values.originalProjects = originalProjects
  }
}

module.exports = { maximum, records, store, relative, personalFolder, originals, detach }
