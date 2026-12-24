'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { directory, info, portable, readDirect, separateProject } = require('../packages/files.cjs')
const { libraryID } = require('../console/storage.cjs')
const { reviewRelease, requireUpgrade } = require('./system-release.cjs')

const token = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const text = value => Buffer.from(JSON.stringify(value) + '\n')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const create = folder => fs.mkdirSync(folder, { mode: 0o700 })
const tag = 'TeleOS Universal development installation 1'

function check(ok) {
  if (!ok) throw new Error('Check the installation, active process, library and recovery records.')
}

function fresh(file, bytes) {
  const fd = fs.openSync(file, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, bytes)
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
  check(readDirect(file, bytes.length).equals(bytes))
}

function location(folder) {
  const { dev, ino } = directory(folder)
  return digest(text([folder, dev.toString(), ino.toString()]))
}

function owner(root, library) {
  return text({ tag, location: location(root), library })
}

// Read one selected installation only. A fresh install can never adopt an
// existing directory, including an empty one or another Universal copy.
function inspectDestination(root, library, first) {
  separateProject(root, library)
  check(path.resolve(root) === root && portable(path.basename(root)))
  const parent = path.dirname(root)
  const parentID = location(parent)
  check(!info(path.join(parent, '.git')))
  const scope = libraryID(library)
  let installation = null
  if (first) {
    check(!info(root))
  } else {
    installation = location(root)
    check(!info(path.join(root, '.git')) &&
      readDirect(path.join(root, 'owner'), 1024).equals(owner(root, scope)))
  }
  return Object.freeze({ root, library, parentID, scope, installation })
}

function folderFor(root, id) {
  check(token.test(id))
  return path.join(root, 'copy-' + id)
}

function marker(n, id) {
  return String(n).padStart(6, '0') + '-' + id
}

function readCopy(root, id, trust, previous) {
  const folder = folderFor(root, id)
  directory(folder)
  const bytes = readDirect(path.join(folder, 'release.json'), 4096)
  const signature = readDirect(path.join(folder, 'signature'), 64)
  const record = readDirect(path.join(folder, 'reference.json'), 1024)
  const reference = JSON.parse(record)
  const release = reviewRelease(bytes, signature, { ...trust, url: reference.url })
  check(record.equals(text({ url: release.url, previous: previous?.release.identity ?? null })))
  if (previous) requireUpgrade(previous.release, release)
  const application = path.join(folder, 'application')
  directory(application)
  return Object.freeze({ id, folder: application, release })
}

function markers(history) {
  const original = directory(history)
  const names = []
  const entries = fs.opendirSync(history)
  try {
    for (let item; (item = entries.readSync());) {
      check(item.isDirectory() && names.length < 4096)
      names.push(item.name)
    }
  } finally { entries.closeSync() }
  directory(history, original)
  return names.sort()
}

// An empty marker directory is an atomic, exclusive commit point. Never
// rewrite the previous marker or move a running executable. Unselected
// candidate directories do not participate in startup or recovery.
function selections(binding, trust) {
  const { root, library } = binding
  const where = inspectDestination(root, library, false)
  check(where.scope === binding.scope && where.installation === binding.installation && where.parentID === binding.parentID)
  const history = path.join(root, 'selections')
  const names = markers(history)
  let current, previous
  for (const [i, name] of names.entries()) {
    const id = name.slice(7)
    check(marker(i + 1, id) === name)
    const selected = path.join(history, name)
    directory(selected)
    const markerDir = fs.opendirSync(selected)
    try { check(!markerDir.readSync()) } finally { markerDir.closeSync() }
    previous = current
    current = readCopy(root, id, trust, previous)
  }
  return Object.freeze({ count: names.length, current, previous, pending: !!info(path.join(root, 'pending')) })
}

function reserve(binding, trust, signed, last) {
  const releaseRecord = reviewRelease(signed.bytes, signed.signature, { ...trust, url: signed.url })
  if (last?.current) requireUpgrade(last.current.release, releaseRecord)
  const { root, library, scope } = binding
  const first = !binding.installation
  check(first ? !last : last?.current && !last.pending)
  const selected = inspectDestination(root, library, first)
  check(selected.scope === scope && selected.installation === binding.installation && selected.parentID === binding.parentID)
  if (first) {
    create(root)
    fresh(path.join(root, 'owner'), owner(root, scope))
    create(path.join(root, 'selections'))
  }
  const where = inspectDestination(root, library, false)
  const pending = path.join(root, 'pending')
  const id = randomUUID()
  const bytes = text(id)
  fresh(pending, bytes)
  const pendingID = info(pending)
  const folder = folderFor(root, id)
  const application = path.join(folder, 'application')
  function owned() {
    check(location(root) === where.installation)
    const stat = info(pending)
    check(stat?.dev === pendingID.dev && stat?.ino === pendingID.ino &&
      readDirect(pending, 128).equals(bytes))
  }
  function release() {
    owned()
    fs.unlinkSync(pending)
  }
  try {
    function current() {
      owned()
      const head = selections(where, trust)
      check(head.pending && head.count < 4096 && head.count === (last?.count ?? 0) &&
        head.current?.release.identity === last?.current?.release.identity)
      return head
    }
    current()
    create(folder)
    fresh(path.join(folder, 'release.json'), signed.bytes)
    fresh(path.join(folder, 'signature'), signed.signature)
    fresh(path.join(folder, 'reference.json'), text({ url: signed.url, previous: last?.current?.release.identity ?? null }))
    create(application)
    const original = directory(application)
    function staged() {
      const head = current()
      directory(application, original)
      const copy = readCopy(root, id, trust, head.current)
      check(copy.release.identity === releaseRecord.identity)
      return copy
    }
    function select(expected) {
      const copy = staged()
      check(copy.release.identity === expected)
      const name = marker((last?.count ?? 0) + 1, id)
      create(path.join(root, 'selections', name))
      return copy
    }
    return Object.freeze({ where, application, staged, select, release })
  } catch (error) {
    release()
    throw error
  }
}

module.exports = { inspectDestination, selections, reserve }
