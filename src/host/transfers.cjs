'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { directory, readDirect, info, portable } = require('../packages/files.cjs')

const limit = 8 * 1024 ** 2
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino
const formats = new Map(Object.entries({
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
  bin: '', dat: '', save: '', sav: '', teleos: ''
}))
const extension = name => path.extname(name).slice(1).toLowerCase()
const normal = file => file.normalize().toLowerCase()

function check(ok) {
  if (!ok) throw new Error('Choose a new, regular file outside application storage')
}

function external(file, excluded) {
  check(typeof file === 'string' && path.isAbsolute(file) && path.normalize(file) === file &&
    portable(path.basename(file)) && !file.includes('\0') &&
    !file.split(path.sep).some(name => ['.git', '.ssh', '.gnupg', '.aws'].includes(normal(name))))
  const key = normal(file)
  for (const root of excluded) {
    const dir = normal(path.resolve(root))
    check(key !== dir && !key.startsWith(dir + path.sep))
  }
}

// Deliver a bounded in-memory snapshot. A File backed by the selected
// filesystem path could still expose later edits after a game is resumed.
function selection(files, multiple, excluded) {
  check(Array.isArray(files) && files.length > 0 && files.length <= (multiple ? 8 : 1))
  let remaining = limit
  const seen = new Set()
  return files.map(file => {
    external(file, excluded)
    const name = path.basename(file)
    check(!seen.has(normal(file)))
    seen.add(normal(file))
    const bytes = readDirect(file, remaining)
    remaining -= bytes.length
    return { name, type: formats.get(extension(name)) || '', data: bytes.toString('base64') }
  })
}

function exportName(name) {
  return portable(name) && formats.has(extension(name)) ? name : 'Game export.bin'
}

// Never open the chosen destination for writing. A fully written sibling
// is published with a hard link, which fails if any file already exists.
function exportFile(file, bytes, excluded) {
  external(file, excluded)
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit &&
    exportName(path.basename(file)) === path.basename(file))
  const parent = path.dirname(file)
  const root = directory(parent)
  check(!info(file))
  const stage = path.join(parent, '.teleos-export-' + randomUUID())
  const fd = fs.openSync(stage, 'wx', 0o600)
  let own
  try {
    try {
      own = fs.fstatSync(fd, { bigint: true })
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    directory(parent, root)
    check(same(own, info(stage)) && readDirect(stage, limit).equals(bytes))
    directory(parent, root)
    fs.linkSync(stage, file)
  } finally {
    directory(parent, root)
    if (same(own, info(stage))) fs.unlinkSync(stage)
  }
}

module.exports = { limit, selection, exportName, exportFile, external }
