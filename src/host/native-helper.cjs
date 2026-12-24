'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { directory, readDirect } = require('../packages/files.cjs')
const { host } = require('../../tools/targets.cjs')

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const maximum = 2 * 1024 * 1024
const sources = Object.freeze({ channel: 'channels.c', power: 'power.c', bluetooth: 'bluetooth.c' })

function check(ok) {
  if (!ok) throw new Error('Check the selected desktop helper, source and target')
}

// Require the explicit local build of a known helper. Never look for
// executable code on PATH, in a user library or in downloaded packages.
function nativeHelper(kind) {
  check(Object.hasOwn(sources, kind))
  const name = 'teleos-' + kind + (process.platform === 'win32' ? '.exe' : '')
  function verify(root, id) {
    check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))
    const folder = path.join(root, 'out', kind + '-' + id)
    directory(folder)
    check(isDeepStrictEqual(fs.readdirSync(folder).sort(), ['helper.json', name]))
    const manifest = readDirect(path.join(folder, 'helper.json'), 1024)
    check(hash(manifest) === id)
    const bytes = readDirect(path.join(folder, name), maximum)
    const source = hash(readDirect(path.join(root, 'native', sources[kind]), 65536))
    check(isDeepStrictEqual(JSON.parse(manifest), {
      format: 1, target: host().id, source, binary: hash(bytes)
    }))
    return bytes
  }

  function prepare(root, id, scratch) {
    const bytes = verify(root, id)
    const expected = hash(bytes)
    const base = directory(scratch)
    const binary = path.join(scratch, name)
    fs.writeFileSync(binary, bytes, { flag: 'wx', mode: 0o500 })
    return () => {
      directory(scratch, base)
      check(hash(readDirect(binary, maximum)) === expected)
      return binary
    }
  }
  return Object.freeze({ verify, prepare })
}

module.exports = { nativeHelper }
